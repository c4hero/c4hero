import { useMemo, useRef, useState } from 'react'
import { ChevronDown, Plus, RotateCcw, Tag as TagIcon, X } from 'lucide-react'
import DialogShell from '@/components/shared/DialogShell'
import { useWorkspaceStore, buildElementMap, BUILTIN_TAGS } from '@/store/workspace'
import type { ElementStyle, RelationshipStyle } from '@/types/model'
import { RELATIONSHIP_BASE_TAG, inheritsLowerRelationshipOpacity } from '@/lib/relationshipStyles'
import { ColorPicker } from '../tagStyleControls'
import {
  PRESET_COLORS as TAG_PRESET_COLORS,
  TAG_TEXT_PRESETS,
  STRUCTURIZR_SHAPES as TAG_SHAPES,
  fieldInputStyle,
} from '../tagStyleConstants'
import { IconField, LineSample, NumberField, OpacityField } from './styleEditorControls'

const DEFAULT_BUILTIN_TAGS = ['Person', 'Software System', 'Container', 'Component', 'Element', 'Relationship',
  'Web Application', 'Service', 'Database', 'Queue', 'Mobile App', 'File System']

const COL_TEMPLATE = 'minmax(190px, 1.4fr) minmax(180px, 1.2fr) minmax(160px, 1.1fr) 130px 110px 150px 32px 32px'
const MORE_TEMPLATE = 'minmax(170px, 1fr) 110px 110px minmax(280px, 2fr)'
const REL_COL_TEMPLATE = 'minmax(210px, 1.5fr) minmax(180px, 1.2fr) 100px 120px 100px 150px 32px'
const TABLE_MIN_WIDTH = 960

type StyleTab = 'elements' | 'relationships'

/** The style editor: one tab per Structurizr style kind, one row per tag.
 *  Every `ElementStyle` and `RelationshipStyle` property is editable here; the
 *  less common element ones sit in each row's "More" section. Styles stay
 *  tag-scoped, as in Structurizr. */
export default function TagManagerDialog({ onClose }: { onClose: () => void }) {
  const workspace = useWorkspaceStore((s) => s.workspace)
  const renameTag = useWorkspaceStore((s) => s.renameTag)
  const removeTagGlobal = useWorkspaceStore((s) => s.removeTagGlobal)
  const updateElementStyle = useWorkspaceStore((s) => s.updateElementStyle)
  const updateRelationshipStyle = useWorkspaceStore((s) => s.updateRelationshipStyle)
  const removeRelationshipStyle = useWorkspaceStore((s) => s.removeRelationshipStyle)
  const [tab, setTab] = useState<StyleTab>('elements')

  const elementMap = useMemo(() => workspace ? buildElementMap(workspace) : new Map(), [workspace])

  const tags = useMemo(() => {
    const tagSet = new Set<string>(['Person', 'Software System', 'Container', 'Component'])
    if (!workspace) return Array.from(tagSet)
    for (const el of elementMap.values()) {
      for (const tag of (el as { tags: string[] }).tags) {
        if (!DEFAULT_BUILTIN_TAGS.includes(tag)) tagSet.add(tag)
      }
    }
    for (const s of workspace.views.configuration.styles.elements) tagSet.add(s.tag)
    return Array.from(tagSet)
  }, [workspace, elementMap])

  const styleByTag = useMemo(() => {
    const map = new Map<string, ElementStyle>()
    const styles = workspace?.views.configuration.styles.elements ?? []
    for (const s of styles) map.set(s.tag, s)
    return map
  }, [workspace])

  // Show built-in type tags first (in canonical order), then everything else alphabetically.
  const orderedTags = useMemo(() => {
    const typeOrder = ['Person', 'Software System', 'Container', 'Component']
    const types = typeOrder.filter((t) => tags.includes(t))
    const rest = tags.filter((t) => !typeOrder.includes(t)).sort((a, b) => a.localeCompare(b))
    return [...types, ...rest]
  }, [tags])

  // Relationship tags: the built-in base tag pinned first, then every tag a
  // relationship carries or a relationship style names, alphabetically.
  const relationshipTags = useMemo(() => {
    const rest = new Set<string>()
    for (const rel of workspace?.model.relationships ?? []) {
      for (const tag of rel.tags) rest.add(tag)
    }
    for (const s of workspace?.views.configuration.styles.relationships ?? []) rest.add(s.tag)
    rest.delete(RELATIONSHIP_BASE_TAG)
    return [RELATIONSHIP_BASE_TAG, ...Array.from(rest).sort((a, b) => a.localeCompare(b))]
  }, [workspace])

  const relationshipStyleByTag = useMemo(() => {
    const map = new Map<string, RelationshipStyle>()
    for (const s of workspace?.views.configuration.styles.relationships ?? []) map.set(s.tag, { ...map.get(s.tag), ...s })
    return map
  }, [workspace])

  // Per-row facts that walk every relationship: worked out once per workspace
  // change, not on every render (each keystroke in the new-tag box renders).
  const relationshipRowFacts = useMemo(() => {
    const relationships = workspace?.model.relationships ?? []
    const relStyles = workspace?.views.configuration.styles.relationships ?? []
    const carried = new Set<string>()
    for (const rel of relationships) for (const tag of rel.tags) carried.add(tag)
    return new Map(relationshipTags.map((tag) => [tag, {
      removable: tag !== RELATIONSHIP_BASE_TAG && !carried.has(tag),
      explicitFullOpacity: inheritsLowerRelationshipOpacity(tag, relationships, relStyles),
    }]))
  }, [workspace, relationshipTags])

  const [newTagDraft, setNewTagDraft] = useState('')
  const newTagInputRef = useRef<HTMLInputElement>(null)
  const activeTags = tab === 'elements' ? tags : relationshipTags

  function handleAddTag() {
    const v = newTagDraft.trim()
    if (!v) return
    if (activeTags.includes(v)) {
      newTagInputRef.current?.focus()
      return
    }
    // A tag exists once anything references it OR a style entry is created
    // for it. Seeding an empty style row is the simplest way to make the new
    // tag immediately appear and become editable here.
    if (tab === 'elements') updateElementStyle({ tag: v })
    else updateRelationshipStyle({ tag: v })
    setNewTagDraft('')
    newTagInputRef.current?.focus()
  }

  if (!workspace) return null

  return (
    <DialogShell
      onClose={onClose}
      ariaLabel="Manage tags"
      style={{
        width: 'min(1120px, calc(100vw - 32px))',
        maxHeight: 'min(82vh, 760px)',
        display: 'flex',
        flexDirection: 'column',
        // DialogShell ships no default background — without these the modal
        // body sits transparent over the dimmed canvas backdrop. Match the
        // surface tones used by SearchDialog / ExportDialog for consistency.
        background: 'var(--color-bg-panel)',
        border: '1px solid var(--color-border)',
        borderRadius: 'var(--radius-lg)',
        boxShadow: '0 24px 60px -12px rgba(0, 0, 0, 0.6), 0 0 0 1px rgba(0, 0, 0, 0.2)',
        overflow: 'hidden',
      }}
    >
      {/* Header */}
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          padding: '14px 18px 0',
        }}
      >
        <TagIcon size={16} style={{ color: 'var(--color-accent)' }} />
        <h2
          style={{
            margin: 0,
            fontSize: 'var(--text-sm)',
            fontWeight: 700,
            color: 'var(--color-text-primary)',
            letterSpacing: '-0.005em',
          }}
        >
          Manage tags
        </h2>
        <span style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
          {activeTags.length} {activeTags.length === 1 ? 'tag' : 'tags'}
        </span>
        <button
          type="button"
          onClick={() => newTagInputRef.current?.focus()}
          className="hover-lift"
          style={{
            marginLeft: 'auto',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            padding: '5px 10px',
            borderRadius: 'var(--radius-sm)',
            border: '1px solid var(--color-accent)',
            background: 'transparent',
            color: 'var(--color-accent)',
            fontSize: 'var(--text-xs)',
            fontWeight: 600,
            cursor: 'pointer',
          }}
        >
          <Plus size={12} />
          New tag
        </button>
        <button
          type="button"
          onClick={onClose}
          className="btn-icon"
          aria-label="Close tag manager"
          title="Close"
          style={{ minWidth: 26, minHeight: 26, padding: 4 }}
        >
          <X size={14} />
        </button>
      </header>

      {/* Tabs */}
      <div
        role="tablist"
        aria-label="Style kind"
        style={{ display: 'flex', gap: 4, padding: '8px 18px 0', borderBottom: '1px solid var(--color-border)' }}
      >
        {([['elements', 'Element styles'], ['relationships', 'Relationship styles']] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`style-tab-${id}`}
            aria-selected={tab === id}
            aria-controls={`style-panel-${id}`}
            onClick={() => setTab(id)}
            style={{
              padding: '8px 12px',
              border: 'none',
              borderBottom: tab === id ? '2px solid var(--color-accent)' : '2px solid transparent',
              background: 'transparent',
              color: tab === id ? 'var(--color-text-primary)' : 'var(--color-text-muted)',
              fontSize: 11,
              fontWeight: 700,
              letterSpacing: '0.06em',
              textTransform: 'uppercase',
              cursor: 'pointer',
            }}
          >
            {label}
          </button>
        ))}
      </div>

      <div
        role="tabpanel"
        id={`style-panel-${tab}`}
        aria-labelledby={`style-tab-${tab}`}
        style={{ flex: 1, minHeight: 0, overflow: 'auto', display: 'flex', flexDirection: 'column' }}
      >
        {/* Column headers */}
        <div style={{ ...headerRowStyle, gridTemplateColumns: tab === 'elements' ? COL_TEMPLATE : REL_COL_TEMPLATE }}>
          {tab === 'elements' ? (
            <>
              <span>Tag</span>
              <span>Background</span>
              <span>Text</span>
              <span>Shape</span>
              <span>Border</span>
              <span>Opacity</span>
              <span></span>
              <span></span>
            </>
          ) : (
            <>
              <span>Tag</span>
              <span>Color</span>
              <span>Thickness</span>
              <span>Line</span>
              <span>Font size</span>
              <span>Opacity</span>
              <span></span>
            </>
          )}
        </div>

        {/* Body — rows */}
        <div style={{ padding: '6px 18px' }}>
          {tab === 'elements' ? (
            orderedTags.map((tag) => (
              <TagRow
                key={tag}
                tag={tag}
                style={styleByTag.get(tag)}
                builtIn={BUILTIN_TAGS.has(tag)}
                onUpdate={(patch) => updateElementStyle({ tag, ...patch })}
                onRename={(next) => renameTag(tag, next)}
                onRemove={() => removeTagGlobal(tag)}
              />
            ))
          ) : (
            relationshipTags.map((tag) => (
              <RelationshipTagRow
                key={tag}
                tag={tag}
                style={relationshipStyleByTag.get(tag)}
                removable={relationshipRowFacts.get(tag)?.removable ?? false}
                explicitFullOpacity={relationshipRowFacts.get(tag)?.explicitFullOpacity ?? false}
                onUpdate={(patch) => updateRelationshipStyle({ tag, ...patch })}
                onClear={() => removeRelationshipStyle(tag)}
              />
            ))
          )}
        </div>
      </div>

      {/* Footer: add new tag */}
      <footer
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          padding: '12px 18px',
          borderTop: '1px solid var(--color-border)',
        }}
      >
        <input
          ref={newTagInputRef}
          type="text"
          value={newTagDraft}
          onChange={(e) => setNewTagDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleAddTag() } }}
          placeholder={tab === 'elements' ? 'New tag name…' : 'New relationship tag name…'}
          aria-label={tab === 'elements' ? 'New tag name' : 'New relationship tag name'}
          style={{
            flex: 1,
            height: 32,
            padding: '0 12px',
            borderRadius: 'var(--radius-sm)',
            border: '1px solid var(--color-border)',
            background: 'var(--color-surface-2)',
            color: 'var(--color-text-primary)',
            fontSize: 'var(--text-xs)',
            outline: 'none',
          }}
        />
        <button
          type="button"
          onClick={handleAddTag}
          disabled={!newTagDraft.trim()}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            padding: '7px 14px',
            borderRadius: 'var(--radius-sm)',
            border: '1px solid var(--color-accent)',
            background: newTagDraft.trim() ? 'var(--color-accent)' : 'transparent',
            color: newTagDraft.trim() ? 'var(--color-bg-primary)' : 'var(--color-text-muted)',
            fontSize: 'var(--text-xs)',
            fontWeight: 700,
            cursor: newTagDraft.trim() ? 'pointer' : 'not-allowed',
            opacity: newTagDraft.trim() ? 1 : 0.6,
          }}
        >
          <Plus size={12} />
          Add
        </button>
      </footer>
    </DialogShell>
  )
}

// ─── Element row ───────────────────────────────────────────────────────

function TagRow({
  tag, style, builtIn,
  onUpdate, onRename, onRemove,
}: {
  tag: string
  style: ElementStyle | undefined
  builtIn: boolean
  onUpdate: (patch: Partial<ElementStyle>) => void
  onRename: (next: string) => void
  onRemove: () => void
}) {
  const [draft, setDraft] = useState(tag)
  const [focused, setFocused] = useState(false)
  const [expanded, setExpanded] = useState(false)
  if (!focused && draft !== tag) setDraft(tag)

  function commitRename() {
    setFocused(false)
    const trimmed = draft.trim()
    if (trimmed && trimmed !== tag) onRename(trimmed)
    else setDraft(tag)
  }

  // Chip preview — uses the live style values so the chip mirrors what the
  // node will look like. Falls back to neutral surface tones when unset.
  const chipBg = style?.background || 'var(--color-surface-3)'
  const chipFg = style?.color || 'var(--color-text-primary)'
  const chipBorderLine = style?.border ? style.border.toLowerCase() : 'solid'
  const chipBorderWidth = Math.min(3, Math.max(1, style?.strokeWidth ?? 1))
  const chipBorder = style?.stroke || style?.border || style?.strokeWidth
    ? `${chipBorderWidth}px ${chipBorderLine} ${style?.stroke ?? 'var(--color-border)'}`
    : '1px solid var(--color-border)'
  const chipShape = (style?.shape ?? '').toLowerCase()
  const chipRadius = chipShape === 'roundedbox' || chipShape === 'pill' ? 999 : 4
  const moreCount = [style?.stroke, style?.strokeWidth, style?.fontSize, style?.icon].filter((v) => v !== undefined && v !== '').length

  return (
    <div style={{ borderBottom: '1px solid rgba(255,255,255,0.04)', minWidth: TABLE_MIN_WIDTH }} data-style-row={tag}>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: COL_TEMPLATE,
          gap: 10,
          alignItems: 'center',
          padding: '7px 0',
        }}
      >
        {/* TAG: chip preview + editable name */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          <span
            aria-hidden="true"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              padding: '2px 8px',
              borderRadius: chipRadius,
              background: chipBg,
              color: chipFg,
              border: chipBorder,
              fontSize: 11,
              fontWeight: 600,
              maxWidth: 110,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              flexShrink: 0,
              opacity: style?.opacity != null ? style.opacity / 100 : 1,
            }}
          >
            {tag}
          </span>
          {builtIn ? (
            <span
              style={{
                flex: 1,
                fontSize: 'var(--text-xs)',
                color: 'var(--color-text-muted)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
              title="Built-in tag — name not editable"
            >
              {tag}
            </span>
          ) : (
            <input
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onFocus={() => setFocused(true)}
              onBlur={commitRename}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLElement).blur() }
                if (e.key === 'Escape') { setDraft(tag); (e.target as HTMLElement).blur() }
              }}
              aria-label={`Rename tag ${tag}`}
              style={{
                flex: 1,
                minWidth: 0,
                height: 26,
                padding: '0 7px',
                borderRadius: 'var(--radius-sm)',
                border: focused ? '1px solid var(--color-accent)' : '1px solid transparent',
                background: focused ? 'var(--color-surface-3)' : 'transparent',
                color: 'var(--color-text-primary)',
                fontSize: 'var(--text-xs)',
                outline: 'none',
                transition: 'border-color 0.12s, background 0.12s',
              }}
            />
          )}
        </div>

        {/* BACKGROUND */}
        <div>
          <ColorPicker
            value={style?.background ?? ''}
            onChange={(v) => onUpdate({ background: v || undefined })}
            presets={TAG_PRESET_COLORS}
            label={`Background for ${tag}`}
          />
        </div>

        {/* TEXT */}
        <div>
          <ColorPicker
            value={style?.color ?? ''}
            onChange={(v) => onUpdate({ color: v || undefined })}
            presets={TAG_TEXT_PRESETS}
            label={`Text color for ${tag}`}
          />
        </div>

        {/* SHAPE */}
        <div>
          <select
            value={style?.shape ?? ''}
            onChange={(e) => onUpdate({ shape: e.target.value || undefined })}
            aria-label={`Shape for ${tag}`}
            style={fieldInputStyle}
          >
            <option value="">default</option>
            {TAG_SHAPES.map((s) => <option key={s} value={s}>{s.toLowerCase()}</option>)}
          </select>
        </div>

        {/* BORDER */}
        <div>
          <select
            value={style?.border ?? ''}
            onChange={(e) => onUpdate({ border: e.target.value || undefined })}
            aria-label={`Border for ${tag}`}
            style={fieldInputStyle}
          >
            <option value="">default</option>
            <option value="Solid">solid</option>
            <option value="Dashed">dashed</option>
            <option value="Dotted">dotted</option>
          </select>
        </div>

        {/* OPACITY */}
        <OpacityField value={style?.opacity} onChange={(opacity) => onUpdate({ opacity })} label={`Opacity for ${tag}`} />

        {/* MORE */}
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            aria-label={`More styles for ${tag}`}
            title={moreCount > 0 ? `More styles (${moreCount} set)` : 'More styles: stroke, font size, icon'}
            style={{
              ...iconButtonStyle,
              position: 'relative',
              color: expanded || moreCount > 0 ? 'var(--color-accent)' : 'var(--color-text-muted)',
            }}
          >
            <ChevronDown size={13} style={{ transform: expanded ? 'rotate(180deg)' : undefined, transition: 'transform 0.12s' }} />
            {moreCount > 0 && !expanded ? (
              <span
                aria-hidden="true"
                style={{ position: 'absolute', top: 3, right: 3, width: 5, height: 5, borderRadius: 999, background: 'var(--color-accent)' }}
              />
            ) : null}
          </button>
        </div>

        {/* REMOVE */}
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          {!builtIn ? (
            <button
              type="button"
              onClick={onRemove}
              className="hover-danger"
              aria-label={`Remove tag ${tag}`}
              title="Remove tag"
              style={iconButtonStyle}
            >
              <X size={12} />
            </button>
          ) : null}
        </div>
      </div>

      {expanded ? (
        <div
          data-style-more={tag}
          style={{
            display: 'grid',
            gridTemplateColumns: MORE_TEMPLATE,
            gap: 12,
            alignItems: 'start',
            margin: '0 0 10px',
            padding: '10px 12px',
            borderRadius: 'var(--radius-sm)',
            background: 'var(--color-surface-2)',
          }}
        >
          <MoreField label="Stroke">
            <ColorPicker
              value={style?.stroke ?? ''}
              onChange={(v) => onUpdate({ stroke: v || undefined })}
              presets={TAG_PRESET_COLORS}
              label={`Stroke for ${tag}`}
            />
          </MoreField>
          <MoreField label="Stroke width">
            <NumberField value={style?.strokeWidth} onCommit={(strokeWidth) => onUpdate({ strokeWidth })} min={1} max={10} label={`Stroke width for ${tag}`} />
          </MoreField>
          <MoreField label="Font size">
            <NumberField value={style?.fontSize} onCommit={(fontSize) => onUpdate({ fontSize })} min={6} max={72} label={`Font size for ${tag}`} />
          </MoreField>
          <MoreField label="Icon">
            <IconField value={style?.icon} onChange={(icon) => onUpdate({ icon })} tag={tag} />
          </MoreField>
        </div>
      ) : null}
    </div>
  )
}

function MoreField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
      <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--color-text-muted)' }}>
        {label}
      </span>
      {children}
    </div>
  )
}

// ─── Relationship row ──────────────────────────────────────────────────

function RelationshipTagRow({ tag, style, removable, explicitFullOpacity, onUpdate, onClear }: {
  tag: string
  style: RelationshipStyle | undefined
  /** No relationship carries the tag, so the row exists only for its style
   *  entry (a tag added here): clearing it is the only way to drop the row. */
  removable: boolean
  /** The tag would inherit a lower opacity, so 100 has to be stored to win. */
  explicitFullOpacity: boolean
  onUpdate: (patch: Partial<RelationshipStyle>) => void
  onClear: () => void
}) {
  const hasStyle = !!style && Object.entries(style).some(([k, v]) => k !== 'tag' && v !== undefined)
  return (
    <div
      data-relationship-style-row={tag}
      style={{
        display: 'grid',
        gridTemplateColumns: REL_COL_TEMPLATE,
        gap: 10,
        alignItems: 'center',
        padding: '7px 0',
        borderBottom: '1px solid rgba(255,255,255,0.04)',
        minWidth: TABLE_MIN_WIDTH,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
        <LineSample style={style} />
        <span
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: 'var(--text-xs)',
            color: tag === RELATIONSHIP_BASE_TAG ? 'var(--color-text-muted)' : 'var(--color-text-primary)',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
          title={tag === RELATIONSHIP_BASE_TAG ? 'Built-in tag: applies to every relationship' : tag}
        >
          {tag}
        </span>
      </div>

      <div>
        <ColorPicker
          value={style?.color ?? ''}
          onChange={(v) => onUpdate({ color: v || undefined })}
          presets={TAG_PRESET_COLORS}
          label={`Color for relationship tag ${tag}`}
        />
      </div>

      <NumberField value={style?.thickness} onCommit={(thickness) => onUpdate({ thickness })} min={1} max={10} label={`Thickness for ${tag}`} />

      <select
        value={style?.dashed === undefined ? '' : style.dashed ? 'dashed' : 'solid'}
        onChange={(e) => onUpdate({ dashed: e.target.value === '' ? undefined : e.target.value === 'dashed' })}
        aria-label={`Line for ${tag}`}
        style={fieldInputStyle}
      >
        <option value="">default</option>
        <option value="dashed">dashed</option>
        <option value="solid">solid</option>
      </select>

      <NumberField value={style?.fontSize} onCommit={(fontSize) => onUpdate({ fontSize })} min={6} max={72} label={`Font size for relationship tag ${tag}`} />

      <OpacityField value={style?.opacity} onChange={(opacity) => onUpdate({ opacity })} label={`Opacity for relationship tag ${tag}`} explicitFull={explicitFullOpacity} />

      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        {hasStyle || removable ? (
          <button
            type="button"
            onClick={onClear}
            className="hover-danger"
            aria-label={`Clear style for ${tag}`}
            title="Clear this tag's relationship style"
            style={iconButtonStyle}
          >
            <RotateCcw size={12} />
          </button>
        ) : null}
      </div>
    </div>
  )
}

const headerRowStyle: React.CSSProperties = {
  display: 'grid',
  gap: 10,
  padding: '10px 18px 8px',
  borderBottom: '1px solid var(--color-border)',
  fontSize: 10,
  fontWeight: 700,
  letterSpacing: '0.08em',
  textTransform: 'uppercase',
  color: 'var(--color-text-muted)',
  minWidth: TABLE_MIN_WIDTH + 36,
  boxSizing: 'border-box',
  position: 'sticky',
  top: 0,
  zIndex: 1,
  background: 'var(--color-bg-panel)',
}

const iconButtonStyle: React.CSSProperties = {
  width: 24,
  height: 24,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  borderRadius: 'var(--radius-sm)',
  border: 'none',
  background: 'transparent',
  color: 'var(--color-text-muted)',
  cursor: 'pointer',
  transition: 'background 0.12s, color 0.12s',
}
