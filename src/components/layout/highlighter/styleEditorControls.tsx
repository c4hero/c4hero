import { useRef, useState } from 'react'
import { ImagePlus, X } from 'lucide-react'
import { drawableStyleIcon } from '@/lib/nodeIcon'
import type { RelationshipStyle } from '@/types/model'
import { MAX_ICON_BYTES, fieldInputStyle } from '../tagStyleConstants'

/** A number box that commits on blur or Enter (one undo step per edit, not
 *  per keystroke). Blank means inherit: the property is removed. */
export function NumberField({ value, onCommit, min, max, label, placeholder = 'default' }: {
  value: number | undefined
  onCommit: (value: number | undefined) => void
  min: number
  max: number
  label: string
  placeholder?: string
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const shown = draft ?? (value === undefined ? '' : String(value))

  function commit() {
    if (draft === null) return
    setDraft(null)
    const trimmed = draft.trim()
    if (trimmed === '') { if (value !== undefined) onCommit(undefined); return }
    const n = Number(trimmed)
    if (!Number.isFinite(n)) return
    const clamped = Math.min(max, Math.max(min, Math.round(n)))
    if (clamped !== value) onCommit(clamped)
  }

  return (
    <input
      type="number"
      inputMode="numeric"
      min={min}
      max={max}
      value={shown}
      placeholder={placeholder}
      aria-label={label}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLElement).blur() }
        if (e.key === 'Escape') { setDraft(null) }
      }}
      style={fieldInputStyle}
    />
  )
}

/** Structurizr opacity (0-100) as a slider. 100 is the default and is stored
 *  as unset, unless `explicitFull`: then the style would otherwise inherit a
 *  lower opacity, and 100 is stored so it can override that. */
export function OpacityField({ value, onChange, label, explicitFull = false }: {
  value: number | undefined
  onChange: (value: number | undefined) => void
  label: string
  explicitFull?: boolean
}) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      <input
        type="range"
        min={0}
        max={100}
        step={5}
        value={value ?? 100}
        onChange={(e) => {
          const v = Number(e.target.value)
          onChange(v < 100 || explicitFull ? v : undefined)
        }}
        aria-label={label}
        style={{ flex: 1, minWidth: 0, accentColor: 'var(--color-accent)' }}
      />
      <span
        style={{
          fontSize: 10,
          color: 'var(--color-text-muted)',
          width: 32,
          textAlign: 'right',
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        {value ?? 100}%
      </span>
    </div>
  )
}

/** Element style `icon`: a URL/path typed in, or a small image file embedded
 *  as a data URI. c4hero draws embedded images only (see lib/nodeIcon); a URL
 *  is kept in the DSL for Structurizr and other renderers. */
export function IconField({ value, onChange, tag }: {
  value: string | undefined
  onChange: (value: string | undefined) => void
  tag: string
}) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)
  const [urlDraft, setUrlDraft] = useState<string | null>(null)
  const embedded = drawableStyleIcon(value)
  const shownUrl = urlDraft ?? (value && !embedded ? value : '')

  function commitUrl() {
    if (urlDraft === null) return
    const next = urlDraft.trim()
    setUrlDraft(null)
    setError(null)
    if (next === (value ?? '')) return
    if (next === '' && embedded) return // the box is blank for an embedded image; keep it
    onChange(next || undefined)
  }

  function readFile(file: File) {
    if (!file.type.startsWith('image/')) {
      setError('Choose an image file (PNG, SVG, JPEG, ...).')
      return
    }
    if (file.size > MAX_ICON_BYTES) {
      setError(`That image is ${Math.ceil(file.size / 1024)} KB. Icons are embedded in the DSL, so keep them under ${MAX_ICON_BYTES / 1024} KB.`)
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setError(null)
        onChange(reader.result)
      }
    }
    reader.onerror = () => setError('Could not read that file.')
    reader.readAsDataURL(file)
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <span
          aria-hidden="true"
          style={{
            width: 26,
            height: 26,
            flexShrink: 0,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: 'var(--radius-sm)',
            border: '1px solid var(--color-border)',
            background: 'var(--color-surface-3)',
          }}
        >
          {embedded ? <img src={embedded} alt="" data-icon-preview="" style={{ width: 18, height: 18, objectFit: 'contain' }} /> : null}
        </span>
        <input
          type="text"
          value={shownUrl}
          placeholder={embedded ? 'Embedded image' : 'Image URL or path'}
          aria-label={`Icon URL for ${tag}`}
          onChange={(e) => setUrlDraft(e.target.value)}
          onBlur={commitUrl}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLElement).blur() }
            if (e.key === 'Escape') { setUrlDraft(null) }
          }}
          style={{ ...fieldInputStyle, flex: 1, minWidth: 0 }}
        />
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="btn-icon"
          aria-label={`Upload icon for ${tag}`}
          title={`Embed an image (max ${MAX_ICON_BYTES / 1024} KB)`}
          style={{ minWidth: 26, minHeight: 26, padding: 4 }}
        >
          <ImagePlus size={13} />
        </button>
        {value ? (
          <button
            type="button"
            onClick={() => { setError(null); setUrlDraft(null); onChange(undefined) }}
            className="btn-icon"
            aria-label={`Clear icon for ${tag}`}
            title="Clear icon"
            style={{ minWidth: 26, minHeight: 26, padding: 4 }}
          >
            <X size={12} />
          </button>
        ) : null}
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          hidden
          data-icon-file-input={tag}
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) readFile(file)
            e.target.value = ''
          }}
        />
      </div>
      {error ? (
        <span role="alert" style={{ fontSize: 10, color: 'var(--color-error-text, var(--color-error))' }}>{error}</span>
      ) : value && !embedded ? (
        <span style={{ fontSize: 10, color: 'var(--color-text-muted)' }}>
          Kept for Structurizr. c4hero draws embedded images only.
        </span>
      ) : null}
    </div>
  )
}

/** A 40x12 line sample showing a relationship style's colour, thickness and dash. */
export function LineSample({ style }: { style: RelationshipStyle | undefined }) {
  const thickness = Math.min(6, Math.max(1, style?.thickness ?? 1.5))
  const opacity = style?.opacity != null ? Math.min(100, Math.max(0, style.opacity)) / 100 : 1
  return (
    <svg width={40} height={12} viewBox="0 0 40 12" aria-hidden="true" data-line-sample="" style={{ flexShrink: 0 }}>
      <line
        x1={2}
        y1={6}
        x2={38}
        y2={6}
        stroke={style?.color ?? 'var(--canvas-edge, var(--color-edge))'}
        strokeWidth={thickness}
        strokeDasharray={style?.dashed === true ? '5 3' : undefined}
        strokeLinecap="butt"
        opacity={opacity}
      />
    </svg>
  )
}
