import { useMemo, useState } from 'react'
import { useWorkspaceStore } from '@/store/workspace'
import type { View } from '@/types/model'
import { eligibleStepElements } from '@/lib/dynamicSteps'
import { buildFlowFrames } from '@/lib/flowPlayback'
import { exportDynamicViewAsMermaid, exportDynamicViewAsPlantUml } from '@/lib/sequenceExport'
import { downloadFile } from '@/lib/exportUtils'
import { announce } from '@/lib/announce'
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  CornerUpLeft,
  GitFork,
  Play,
  Plus,
  Square,
  Trash2,
} from 'lucide-react'

const iconButtonStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  padding: 2,
  background: 'none',
  border: 'none',
  borderRadius: 'var(--radius-sm)',
  color: 'var(--color-text-muted)',
  cursor: 'pointer',
}

const selectStyle: React.CSSProperties = {
  flex: 1,
  minWidth: 0,
  fontSize: 12,
  padding: '4px 6px',
  borderRadius: 'var(--radius-sm)',
  border: '1px solid var(--color-border)',
  background: 'var(--color-surface-2)',
  color: 'var(--color-text-primary)',
}

const miniChipBtnStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 3,
  padding: '2px 6px',
  fontSize: 10,
  fontWeight: 600,
  borderRadius: 'var(--radius-sm)',
  border: '1px solid var(--color-border)',
  background: 'var(--color-surface-2)',
  color: 'var(--color-text-secondary)',
  cursor: 'pointer',
}

/** Ordered interaction-step editor for the active dynamic view. Rendered
 *  inside the Add Element flyout shell. */
export default function DynamicStepsEditor({ view }: { view: View }) {
  const workspace = useWorkspaceStore((s) => s.workspace)
  const selectRelationship = useWorkspaceStore((s) => s.selectRelationship)
  const flowPlaybackActive = useWorkspaceStore((s) => s.flowPlaybackActive)
  const startFlowPlayback = useWorkspaceStore((s) => s.startFlowPlayback)
  const stopFlowPlayback = useWorkspaceStore((s) => s.stopFlowPlayback)
  const setFlowPlaybackFrame = useWorkspaceStore((s) => s.setFlowPlaybackFrame)

  const [sourceId, setSourceId] = useState('')
  const [destinationId, setDestinationId] = useState('')
  const [description, setDescription] = useState('')
  const [addParallel, setAddParallel] = useState(false)
  const [editingIndex, setEditingIndex] = useState<number | null>(null)
  const [editText, setEditText] = useState('')
  const [copiedFormat, setCopiedFormat] = useState<'mermaid' | 'plantuml' | null>(null)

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
  const hasSteps = view.relationships.length > 0

  const addStep = () => {
    if (!sourceId || !destinationId || sourceId === destinationId) return
    useWorkspaceStore.getState().addDynamicStep(
      view.key,
      sourceId,
      destinationId,
      description.trim() || undefined,
      { parallel: addParallel && hasSteps },
    )
    setDescription('')
    setAddParallel(false)
  }

  const commitEdit = (index: number) => {
    useWorkspaceStore.getState().updateDynamicStepDescription(view.key, index, editText)
    setEditingIndex(null)
  }

  const copySequence = async (format: 'mermaid' | 'plantuml') => {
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

  return (
    <div style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      <div
        style={{
          padding: '10px 12px 6px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 6,
        }}
      >
        <span className="flyout-label" style={{ margin: 0 }}>Interaction steps</span>
        {hasSteps && (
          <button
            type="button"
            aria-label={flowPlaybackActive ? 'Stop flow playback' : 'Play flow'}
            onClick={() => {
              if (flowPlaybackActive) stopFlowPlayback()
              else startFlowPlayback(0, false)
            }}
            style={{
              ...miniChipBtnStyle,
              background: flowPlaybackActive ? 'var(--color-accent-active)' : 'var(--color-accent)',
              color: flowPlaybackActive ? 'var(--color-accent)' : 'var(--color-bg-primary)',
              borderColor: 'var(--color-accent)',
            }}
          >
            {flowPlaybackActive ? <Square size={10} /> : <Play size={10} />}
            {flowPlaybackActive ? 'Exit' : 'Play'}
          </button>
        )}
      </div>

      <div style={{ overflowY: 'auto', maxHeight: 240, padding: '2px 6px' }}>
        {!hasSteps && (
          <div style={{ padding: '6px 8px', fontSize: 12, color: 'var(--color-text-muted)' }}>
            No steps yet — add the first interaction below.
          </div>
        )}
        {view.relationships.map((step, index) => {
          const rel = relById.get(step.id)
          const from = step.sourceId ?? (step.response ? rel?.destinationId : rel?.sourceId)
          const to = step.destinationId ?? (step.response ? rel?.sourceId : rel?.destinationId)
          const label = `${nameOf.get(from ?? '') ?? from ?? '?'} → ${nameOf.get(to ?? '') ?? to ?? '?'}`
          const stepDescription = step.description ?? rel?.description
          const parallelWithPrev = index > 0 && step.order !== undefined && step.order === view.relationships[index - 1]?.order
          const parallelWithNext = index < view.relationships.length - 1 && step.order !== undefined && step.order === view.relationships[index + 1]?.order
          const inParallelGroup = parallelWithPrev || parallelWithNext

          return (
            <div
              key={`${step.id}-${index}`}
              data-step-row
              data-parallel-step={inParallelGroup ? 'true' : undefined}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                padding: '4px 6px',
                borderRadius: 'var(--radius-sm)',
                borderLeft: inParallelGroup ? '2px solid var(--color-accent)' : '2px solid transparent',
                marginLeft: parallelWithPrev ? 4 : 0,
              }}
            >
              <span
                aria-label={`Step ${step.order}`}
                style={{
                  minWidth: 18,
                  textAlign: 'center',
                  fontSize: 10,
                  fontWeight: 600,
                  borderRadius: 9,
                  padding: '1px 4px',
                  background: inParallelGroup ? 'var(--color-accent-active)' : 'var(--color-surface-3)',
                  color: inParallelGroup ? 'var(--color-accent)' : 'var(--color-text-secondary)',
                  flexShrink: 0,
                }}
              >
                {step.order}
              </span>
              <button
                type="button"
                onClick={() => {
                  selectRelationship(step.id)
                  const fIdx = frameIndexByStepIndex.get(index)
                  if (flowPlaybackActive && fIdx !== undefined) {
                    setFlowPlaybackFrame(fIdx)
                  }
                }}
                title={stepDescription || label}
                style={{
                  flex: 1,
                  minWidth: 0,
                  textAlign: 'left',
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  padding: 0,
                }}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, color: 'var(--color-text-primary)' }}>
                  {step.response && <CornerUpLeft size={10} style={{ flexShrink: 0, color: 'var(--color-text-muted)' }} aria-label="Response" />}
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</span>
                </span>
                {editingIndex === index ? (
                  <input
                    autoFocus
                    value={editText}
                    aria-label={`Step ${step.order} description`}
                    onChange={(e) => setEditText(e.target.value)}
                    onBlur={() => commitEdit(index)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitEdit(index)
                      if (e.key === 'Escape') setEditingIndex(null)
                    }}
                    onClick={(e) => e.stopPropagation()}
                    style={{ ...selectStyle, width: '100%', marginTop: 2 }}
                  />
                ) : (
                  <span
                    onClick={(e) => { e.stopPropagation(); setEditingIndex(index); setEditText(stepDescription ?? '') }}
                    title="Edit description"
                    style={{
                      display: 'block',
                      fontSize: 11,
                      color: 'var(--color-text-muted)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {stepDescription || 'No description'}
                  </span>
                )}
              </button>
              <span style={{ display: 'flex', flexShrink: 0, alignItems: 'center' }}>
                {index > 0 && (
                  <button
                    type="button"
                    aria-label={parallelWithPrev ? `Make step ${index + 1} sequential` : `Run step ${index + 1} in parallel with previous`}
                    aria-pressed={parallelWithPrev}
                    title={parallelWithPrev ? 'Ungroup from parallel step' : 'Run in parallel with previous step'}
                    onClick={() => useWorkspaceStore.getState().toggleDynamicStepParallel(view.key, index)}
                    style={{
                      ...iconButtonStyle,
                      color: parallelWithPrev ? 'var(--color-accent)' : 'var(--color-text-muted)',
                      background: parallelWithPrev ? 'var(--color-accent-active)' : 'none',
                    }}
                  >
                    <GitFork size={11} />
                  </button>
                )}
                <button
                  type="button"
                  aria-label={`Move step ${step.order} up`}
                  disabled={index === 0}
                  onClick={() => useWorkspaceStore.getState().moveDynamicStep(view.key, index, 'up')}
                  style={{ ...iconButtonStyle, opacity: index === 0 ? 0.3 : 1 }}
                >
                  <ArrowUp size={12} />
                </button>
                <button
                  type="button"
                  aria-label={`Move step ${step.order} down`}
                  disabled={index === view.relationships.length - 1}
                  onClick={() => useWorkspaceStore.getState().moveDynamicStep(view.key, index, 'down')}
                  style={{ ...iconButtonStyle, opacity: index === view.relationships.length - 1 ? 0.3 : 1 }}
                >
                  <ArrowDown size={12} />
                </button>
                <button
                  type="button"
                  aria-label={`Delete step ${step.order}`}
                  onClick={() => useWorkspaceStore.getState().deleteDynamicStep(view.key, index)}
                  style={{ ...iconButtonStyle, color: 'var(--color-danger, #e5484d)' }}
                >
                  <Trash2 size={12} />
                </button>
              </span>
            </div>
          )
        })}
      </div>

      {hasSteps && (
        <div
          style={{
            borderTop: '1px solid var(--color-border)',
            padding: '6px 12px',
            display: 'flex',
            alignItems: 'center',
            gap: 6,
          }}
        >
          <span style={{ fontSize: 10, color: 'var(--color-text-muted)', flex: 1 }}>Copy sequence</span>
          <button
            type="button"
            aria-label="Copy Mermaid sequence diagram"
            onClick={() => void copySequence('mermaid')}
            style={miniChipBtnStyle}
          >
            {copiedFormat === 'mermaid' ? <Check size={10} /> : <Copy size={10} />}
            Mermaid
          </button>
          <button
            type="button"
            aria-label="Copy PlantUML sequence diagram"
            onClick={() => void copySequence('plantuml')}
            style={miniChipBtnStyle}
          >
            {copiedFormat === 'plantuml' ? <Check size={10} /> : <Copy size={10} />}
            PlantUML
          </button>
        </div>
      )}

      <div style={{ borderTop: '1px solid var(--color-border)', padding: '8px 12px 10px', display: 'flex', flexDirection: 'column', gap: 6 }}>
        <span className="flyout-label">Add step</span>
        <div style={{ display: 'flex', gap: 6 }}>
          <select aria-label="Step source" value={sourceId} onChange={(e) => setSourceId(e.target.value)} style={selectStyle}>
            <option value="">From…</option>
            {elements.map(el => <option key={el.id} value={el.id}>{el.name}</option>)}
          </select>
          <select aria-label="Step destination" value={destinationId} onChange={(e) => setDestinationId(e.target.value)} style={selectStyle}>
            <option value="">To…</option>
            {elements.map(el => <option key={el.id} value={el.id}>{el.name}</option>)}
          </select>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <input
            aria-label="Step description"
            placeholder="Description (optional)"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') addStep() }}
            style={selectStyle}
          />
          <button
            type="button"
            aria-label="Add step"
            disabled={!sourceId || !destinationId || sourceId === destinationId}
            onClick={addStep}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              padding: '4px 10px',
              fontSize: 12,
              fontWeight: 500,
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--color-border)',
              background: 'var(--color-surface-2)',
              color: 'var(--color-text-primary)',
              cursor: !sourceId || !destinationId || sourceId === destinationId ? 'not-allowed' : 'pointer',
              opacity: !sourceId || !destinationId || sourceId === destinationId ? 0.5 : 1,
              flexShrink: 0,
            }}
          >
            <Plus size={12} /> Add
          </button>
        </div>
        {hasSteps && (
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 11,
              color: 'var(--color-text-secondary)',
              cursor: 'pointer',
              userSelect: 'none',
            }}
          >
            <input
              type="checkbox"
              checked={addParallel}
              onChange={(e) => setAddParallel(e.target.checked)}
              style={{ accentColor: 'var(--color-accent)', margin: 0 }}
            />
            Run in parallel with previous step
          </label>
        )}
        <span style={{ fontSize: 10, color: 'var(--color-text-muted)' }}>
          Picking the reverse of an existing relationship adds a response step.
          Use the fork icon to group parallel steps.
        </span>
      </div>
    </div>
  )
}
