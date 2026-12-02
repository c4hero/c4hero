import { useId, useMemo, useState } from 'react'
import { Check, Eye, Pencil, Plus, X } from 'lucide-react'
import type { Perspective } from '@/types/model'
import { useWorkspaceStore } from '@/store/workspace'
import {
  COMMON_PERSPECTIVE_NAMES,
  normalizePerspectives,
  perspectiveColor,
  upsertPerspective,
  workspacePerspectiveNames,
} from '@/lib/perspectives'

interface PerspectivesEditorProps {
  /** Stable identifier of the element/relationship being edited. Changing it
   *  discards any open add/edit draft so edits never leak onto the next selection. */
  targetKey?: string
  perspectives?: Perspective[]
  onUpdate: (perspectives: Perspective[] | undefined) => void
  disabled?: boolean
}

const errorStyle: React.CSSProperties = {
  fontSize: 'var(--text-xs)',
  color: 'var(--color-error-text)',
  margin: 0,
}

const inputStyle: React.CSSProperties = {
  width: '100%',
  borderRadius: 'var(--radius-sm)',
  border: '1px solid var(--color-border)',
  background: 'var(--color-surface-2)',
  color: 'var(--color-text-primary)',
  padding: '5px 8px',
  fontSize: 12,
  outline: 'none',
}

/** Editor for Structurizr `perspectives { <name> <description> [value] }`
 *  attached to an element, deployment element, or relationship. Clicking a
 *  perspective's eye icon toggles that Perspective Lens across the canvas. */
export default function PerspectivesEditor({ targetKey, perspectives, onUpdate, disabled }: PerspectivesEditorProps) {
  const workspace = useWorkspaceStore((s) => s.workspace)
  const activePerspective = useWorkspaceStore((s) => s.activePerspective)
  const toggleActivePerspective = useWorkspaceStore((s) => s.toggleActivePerspective)
  const listId = useId()

  const items = useMemo(() => perspectives ?? [], [perspectives])
  const [prevTargetKey, setPrevTargetKey] = useState(targetKey)
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [value, setValue] = useState('')

  const [editingIndex, setEditingIndex] = useState<number | null>(null)
  const [editName, setEditName] = useState('')
  const [editDescription, setEditDescription] = useState('')
  const [editValue, setEditValue] = useState('')

  if (prevTargetKey !== targetKey) {
    setPrevTargetKey(targetKey)
    setAdding(false)
    setName('')
    setDescription('')
    setValue('')
    setEditingIndex(null)
    setEditName('')
    setEditDescription('')
    setEditValue('')
  }

  const existingLower = useMemo(
    () => new Set(items.map((p) => p.name.trim().toLowerCase())),
    [items],
  )

  const suggestions = useMemo(() => {
    const wsNames = workspacePerspectiveNames(workspace)
    const seen = new Set<string>()
    const out: string[] = []
    for (const candidate of [...wsNames, ...COMMON_PERSPECTIVE_NAMES]) {
      const key = candidate.toLowerCase()
      if (seen.has(key) || existingLower.has(key)) continue
      seen.add(key)
      out.push(candidate)
    }
    return out
  }, [workspace, existingLower])

  /** The perspective that already uses this name here, ignoring the row being
   *  edited. Names are unique per element (case-insensitive), so saving over
   *  one would silently replace its text. */
  const takenBy = (candidate: string, exceptIndex: number | null): Perspective | undefined => {
    const key = candidate.trim().toLowerCase()
    if (!key) return undefined
    return items.find((p, i) => i !== exceptIndex && p.name.trim().toLowerCase() === key)
  }

  const newNameTakenBy = takenBy(name, null)
  const canSaveNew = name.trim().length > 0 && description.trim().length > 0 && !newNameTakenBy

  const handleAdd = () => {
    if (!canSaveNew || disabled) return
    const next = upsertPerspective(items, {
      name: name.trim(),
      description: description.trim(),
      value: value.trim() || undefined,
    })
    onUpdate(next)
    setName('')
    setDescription('')
    setValue('')
    setAdding(false)
  }

  const startEdit = (idx: number) => {
    const p = items[idx]
    if (!p) return
    setEditingIndex(idx)
    setEditName(p.name)
    setEditDescription(p.description)
    setEditValue(p.value ?? '')
    setAdding(false)
  }

  const commitEdit = () => {
    if (editingIndex === null || disabled) return
    const trimmedName = editName.trim()
    const trimmedDesc = editDescription.trim()
    const trimmedVal = editValue.trim() || undefined
    if (!trimmedName || !trimmedDesc || takenBy(trimmedName, editingIndex)) return
    // Replace in place so the edited perspective keeps its position in the DSL.
    const edited: Perspective = trimmedVal
      ? { name: trimmedName, description: trimmedDesc, value: trimmedVal }
      : { name: trimmedName, description: trimmedDesc }
    onUpdate(normalizePerspectives(items.map((p, i) => (i === editingIndex ? edited : p))))
    setEditingIndex(null)
  }

  const handleRemove = (idx: number) => {
    if (disabled) return
    const next = items.filter((_, i) => i !== idx)
    onUpdate(next.length > 0 ? next : undefined)
    if (editingIndex === idx) setEditingIndex(null)
  }

  return (
    <div className="space-y-2" data-testid="perspectives-editor">
      {items.length > 0 && (
        <div className="space-y-1.5">
          {items.map((p, idx) => {
            const color = perspectiveColor(p.name)
            const isLensActive = activePerspective?.toLowerCase() === p.name.toLowerCase()

            if (editingIndex === idx) {
              const editNameTakenBy = takenBy(editName, idx)
              const canCommit = editName.trim().length > 0 && editDescription.trim().length > 0 && !editNameTakenBy
              return (
                <div
                  key={`${p.name}-${idx}`}
                  className="space-y-1.5 rounded-lg border p-2"
                  style={{ background: 'var(--color-surface-2)', borderColor: 'var(--color-border)' }}
                >
                  <div className="flex gap-1.5">
                    <input
                      autoFocus
                      type="text"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') { e.preventDefault(); commitEdit() }
                        if (e.key === 'Escape') setEditingIndex(null)
                      }}
                      placeholder="Perspective (e.g. Security)"
                      aria-label="Edit perspective name"
                      list={listId}
                      style={{ ...inputStyle, flex: 1 }}
                    />
                    <input
                      type="text"
                      value={editValue}
                      onChange={(e) => setEditValue(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') { e.preventDefault(); commitEdit() }
                        if (e.key === 'Escape') setEditingIndex(null)
                      }}
                      placeholder="Value (opt.)"
                      aria-label="Edit perspective value"
                      style={{ ...inputStyle, width: 92, flexShrink: 0 }}
                    />
                  </div>
                  <input
                    type="text"
                    value={editDescription}
                    onChange={(e) => setEditDescription(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') { e.preventDefault(); commitEdit() }
                      if (e.key === 'Escape') setEditingIndex(null)
                    }}
                    placeholder="Description"
                    aria-label="Edit perspective description"
                    style={inputStyle}
                  />
                  {editNameTakenBy && (
                    <p role="alert" style={errorStyle}>
                      There is already a {editNameTakenBy.name} perspective here.
                    </p>
                  )}
                  <div className="flex justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setEditingIndex(null)}
                      className="rounded-md border px-2 py-1 text-[11px]"
                      style={{ borderColor: 'var(--color-border)', color: 'var(--color-text-muted)', background: 'transparent', cursor: 'pointer' }}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={!canCommit}
                      onClick={commitEdit}
                      aria-label="Save perspective"
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold disabled:opacity-40"
                      style={{ background: 'var(--color-accent)', color: 'var(--color-bg-primary)', border: 'none', cursor: canCommit ? 'pointer' : 'default' }}
                    >
                      <Check size={11} /> Save
                    </button>
                  </div>
                </div>
              )
            }

            return (
              <div
                key={`${p.name}-${idx}`}
                className="group rounded-lg border px-2.5 py-2"
                style={{
                  background: isLensActive ? `color-mix(in srgb, ${color} 10%, var(--color-surface-2))` : 'var(--color-surface-2)',
                  borderColor: isLensActive ? color : 'var(--color-border)',
                }}
              >
                <div className="flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: '50%',
                      background: color,
                      flexShrink: 0,
                    }}
                  />
                  <span className="truncate text-xs font-semibold" style={{ color: 'var(--color-text-primary)' }}>
                    {p.name}
                  </span>
                  {p.value && (
                    <span
                      className="truncate rounded px-1.5 py-0.5 text-[10px] font-semibold"
                      style={{
                        background: `color-mix(in srgb, ${color} 18%, transparent)`,
                        color,
                        maxWidth: 110,
                      }}
                    >
                      {p.value}
                    </span>
                  )}
                  <div className="ml-auto flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => toggleActivePerspective(p.name)}
                      aria-pressed={isLensActive}
                      aria-label={isLensActive ? `Turn off ${p.name} lens` : `View ${p.name} lens on canvas`}
                      title={isLensActive ? `Turn off ${p.name} lens` : `Highlight ${p.name} perspective across canvas`}
                      className="btn-icon !min-h-6 !min-w-6 !p-1"
                      style={{ color: isLensActive ? color : 'var(--color-text-muted)' }}
                    >
                      <Eye size={12} />
                    </button>
                    {!disabled && (
                      <>
                        <button
                          type="button"
                          onClick={() => startEdit(idx)}
                          aria-label={`Edit ${p.name} perspective`}
                          title={`Edit ${p.name}`}
                          className="btn-icon !min-h-6 !min-w-6 !p-1 opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100"
                          style={{ color: 'var(--color-text-muted)' }}
                        >
                          <Pencil size={11} />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemove(idx)}
                          aria-label={`Remove ${p.name} perspective`}
                          title={`Remove ${p.name}`}
                          className="btn-icon !min-h-6 !min-w-6 !p-1 opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100"
                          style={{ color: 'var(--color-text-muted)' }}
                        >
                          <X size={12} />
                        </button>
                      </>
                    )}
                  </div>
                </div>
                {p.description && (
                  <p className="mt-1 text-[11px] leading-snug" style={{ color: 'var(--color-text-secondary)', margin: '4px 0 0' }}>
                    {p.description}
                  </p>
                )}
              </div>
            )
          })}
        </div>
      )}

      {!disabled && (adding ? (
        <div
          className="space-y-1.5 rounded-lg border p-2"
          style={{ background: 'var(--color-surface-2)', borderColor: 'var(--color-border)' }}
        >
          {suggestions.length > 0 && !name && (
            <div className="flex flex-wrap gap-1 pb-0.5">
              {suggestions.slice(0, 5).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setName(s)}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium"
                  style={{
                    background: 'var(--color-surface-3)',
                    border: '1px solid var(--color-border)',
                    color: 'var(--color-text-secondary)',
                    cursor: 'pointer',
                  }}
                >
                  <span style={{ width: 5, height: 5, borderRadius: '50%', background: perspectiveColor(s) }} />
                  {s}
                </button>
              ))}
            </div>
          )}
          <div className="flex gap-1.5">
            <input
              autoFocus
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); handleAdd() }
                if (e.key === 'Escape') { setAdding(false); setName(''); setDescription(''); setValue('') }
              }}
              placeholder="Name (e.g. Security)"
              aria-label="Perspective name"
              list={listId}
              style={{ ...inputStyle, flex: 1 }}
            />
            <input
              type="text"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); handleAdd() }
                if (e.key === 'Escape') { setAdding(false); setName(''); setDescription(''); setValue('') }
              }}
              placeholder="Value (opt.)"
              aria-label="Perspective value"
              style={{ ...inputStyle, width: 92, flexShrink: 0 }}
            />
          </div>
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); handleAdd() }
              if (e.key === 'Escape') { setAdding(false); setName(''); setDescription(''); setValue('') }
            }}
            placeholder="Description (e.g. OAuth2 + mTLS)"
            aria-label="Perspective description"
            style={inputStyle}
          />
          {newNameTakenBy && (
            <p role="alert" style={errorStyle}>
              There is already a {newNameTakenBy.name} perspective here. Edit that one instead.
            </p>
          )}
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => { setAdding(false); setName(''); setDescription(''); setValue('') }}
              className="rounded-md border px-2 py-1 text-[11px]"
              style={{ borderColor: 'var(--color-border)', color: 'var(--color-text-muted)', background: 'transparent', cursor: 'pointer' }}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!canSaveNew}
              onClick={handleAdd}
              aria-label="Add perspective"
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold disabled:opacity-40"
              style={{ background: 'var(--color-accent)', color: 'var(--color-bg-primary)', border: 'none', cursor: canSaveNew ? 'pointer' : 'default' }}
            >
              <Plus size={11} /> Add
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => { setAdding(true); setEditingIndex(null) }}
          className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium"
          style={{
            background: 'var(--color-surface-2)',
            borderColor: 'var(--color-border)',
            color: 'var(--color-text-secondary)',
            cursor: 'pointer',
          }}
        >
          <Plus size={12} /> Add perspective
        </button>
      ))}

      <datalist id={listId}>
        {suggestions.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
    </div>
  )
}
