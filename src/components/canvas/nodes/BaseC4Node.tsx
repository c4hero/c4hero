import { useState, useRef, useCallback, useLayoutEffect } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { LucideIcon } from 'lucide-react'
import {
  ZoomIn,
  AlertTriangle, Lock, BookOpen,
} from 'lucide-react'
import type { C4NodeData } from './types'
import StatusDot from './StatusDot'
import InlineName from './InlineName'
import NodeHandles from './NodeHandles'
import ZoomHoverCard from './ZoomHoverCard'
import { useWorkspaceStore } from '@/store/workspace'
import { useDocsStore, selectElementHasDocs } from '@/store/docs'
import { useZoomLevel } from '@/hooks/useZoomLevel'
import { pickHighlightReason } from '@/lib/highlight'
import { findPerspective, perspectiveColor } from '@/lib/perspectives'

import { SHAPE_ICON_MAP } from '@/lib/nodeIcons'
import { summaryOpacity, headerScale, OPEN_HEADER, LABEL_BELOW } from '@/lib/zoom/motion'
import { useViewportStore } from '@xyflow/react'
import { resolveNodeIcon } from '@/lib/nodeIcon'
import TechIcon from '@/components/shared/TechIcon'
import TechIconTile from './TechIconTile'
import { useNodeTechIcon } from './useNodeTechIcon'

interface BaseC4NodeProps {
  data: C4NodeData
  selected?: boolean
  icon: LucideIcon
  typeColor: string
  chipLabel: string
  tint: string
  borderStyle: string
  ariaPrefix: string
  technology?: string
  isExternal?: boolean
}

export default function BaseC4Node({
  data,
  selected: rfSelected,
  icon: Icon,
  typeColor,
  chipLabel,
  tint,
  borderStyle,
  ariaPrefix,
  technology,
  isExternal,
}: BaseC4NodeProps) {
  const storeSelected = useWorkspaceStore((s) => s.selectedElementIds.includes(data.element.id))
  // useShallow does a shallow array compare so the inline filter doesn't
  // create a "new reference every render → infinite re-render" loop.
  const elementViolations = useWorkspaceStore(
    useShallow((s) => s.scopeViolations.filter((v) => v.elementId === data.element.id)),
  )
  const filters = useWorkspaceStore(useShallow((s) => ({
    tags: s.activeTagFilter,
    statuses: s.activeStatusFilter,
    techs: s.activeTechFilter,
    teams: s.activeTeamFilter,
    perspective: s.activePerspective,
  })))
  const matchedPerspective = findPerspective(data.element.perspectives, filters.perspective)
  const reasonLabel = data.highlighted ? pickHighlightReason(data.element, filters) : null
  const selected = rfSelected || storeSelected
  const { element, childCount, onDrillIn, viewCount = 1 } = data
  const desc = element.description ?? ''
  const style = data.style

  // ─── Resolve tag style overrides ──────────────────────────────────
  const ResolvedIcon = (style?.shape && SHAPE_ICON_MAP[style.shape]) || Icon
  const isPerson = style?.shape === 'Person'
  // Theme/tag styles apply to all elements. External elements are distinguished
  // by their dashed border and "External" chip label — not by opting out of color.
  const resolvedTint = style?.background ?? tint
  const resolvedTypeColor = style?.color ?? typeColor

  // Border: default nodes use their type-colored border from `borderStyle`.
  // When a tag style supplies a custom background, derive the border from that
  // fill (a brighter variant) so the node reads as a cohesive shape instead of
  // fighting the hardcoded type color. Explicit tag-style `stroke` still wins.
  const borderParts = borderStyle.split(' ')
  const borderWidth = style?.strokeWidth ?? (parseInt(borderParts[0]) || 2)
  // Structurizr `border` is Solid | Dashed | Dotted; anything else is ignored
  // rather than handed to CSS, where it would drop the whole border.
  const styleBorder = style?.border?.trim().toLowerCase()
  const borderLine = (styleBorder === 'solid' || styleBorder === 'dashed' || styleBorder === 'dotted' ? styleBorder : undefined)
    ?? borderParts[1] ?? (isExternal ? 'dashed' : 'solid')
  const borderColor = style?.stroke
    ?? (style?.background ? `color-mix(in srgb, ${style.background}, white 32%)` : borderParts.slice(2).join(' '))
  const resolvedBorder = selected
    ? `2px solid ${borderColor}`
    : `${borderWidth}px ${borderLine} ${borderColor}`

  // Icon slot (TEA-254): the element's own `c4hero.icon` choice, then the
  // tag style `icon` (embedded images only), then the technology logo
  // auto-detected from the technology string (TEA-381). See lib/nodeIcon.
  // Until the lazy catalog arrives (or when nothing matches) the node keeps
  // its type glyph.
  const [failedStyleIcon, setFailedStyleIcon] = useState<string | undefined>(undefined)
  const nodeIcon = resolveNodeIcon({
    properties: element.properties,
    technology,
    styleIcon: style?.icon,
    styleIconFailed: failedStyleIcon !== undefined && failedStyleIcon === style?.icon,
  })
  const styleIconSrc = nodeIcon.kind === 'style' ? nodeIcon.src : undefined
  const techIconSlug = nodeIcon.kind === 'tech' ? nodeIcon.slug : undefined
  const { icon: techIcon, fill: techIconFill, pendingProps: techIconPending } = useNodeTechIcon(techIconSlug, resolvedTypeColor)
  const styleIconImg = styleIconSrc ? (
    <img
      src={styleIconSrc}
      alt=""
      aria-hidden="true"
      data-style-icon=""
      draggable={false}
      onError={() => setFailedStyleIcon(style?.icon)}
      style={{ width: isPerson ? 16 : 20, height: isPerson ? 16 : 20, objectFit: 'contain', display: 'block' }}
    />
  ) : null

  // Opacity: Structurizr uses 0–100, CSS uses 0–1
  const resolvedOpacity = style?.opacity != null ? style.opacity / 100 : undefined

  // Font size from tag style (pixels)
  const resolvedFontSize = style?.fontSize

  // Documentation attached through `!docs` / `!adrs` inside this element's
  // block. Resolved from the element's own directives, so no builder plumbing.
  const hasDocs = useDocsStore((s) => selectElementHasDocs(s.bundles, element))

  // Semantic zoom: show different detail levels based on viewport zoom
  const zoomLevel = useZoomLevel(data.semantic?.scale ?? 1)
  const isCompact = zoomLevel === 'compact'
  const isFull = zoomLevel === 'full'
  const nested = !!data.semantic?.nested
  const nameClamp = nested ? 2 : isCompact ? 1 : isFull ? undefined : 2
  const descClamp = nested ? 3 : isCompact ? undefined : isFull ? undefined : 3
  // Too small on screen to read as a card: show the name alone, large.
  const labelOnly = useViewportStore(state => nested && state.transform[2] * (data.semantic?.scale ?? 1) < LABEL_BELOW)
  // An opening card's title shrinks so its contents get the body. Set only
  // while it opens, so a closed card renders exactly as in a Diagram.
  const titleScale = data.semantic?.expandable && data.semantic.reveal > 0 ? headerScale(data.semantic.reveal) : 1
  // The row keeps its layout; its right-hand icons and buttons slide back out
  // to the card's edge instead of shrinking toward the middle with it.
  const toEdge = titleScale !== 1 ? { position: 'relative' as const, left: `calc(100% / ${titleScale} - 100%)` } : undefined
  const cardRef = useRef<HTMLDivElement>(null)
  const reportSize = data.semantic?.onMeasure
  useLayoutEffect(() => {
    const card = cardRef.current
    if (!card || !reportSize) return
    const measure = () => {
      const header = card.querySelector<HTMLElement>('.c4-node-header')!
      // Computed border-box dimensions retain subpixel text layout. offsetHeight
      // rounds to whole pixels, which becomes a visible error at deep zoom.
      const box = getComputedStyle(card)
      reportSize(element.id, { width: parseFloat(box.width) || card.offsetWidth, height: parseFloat(box.height) || card.offsetHeight, headerHeight: header.offsetTop + header.offsetHeight * OPEN_HEADER + 8 })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(card)
    observer.observe(card.querySelector('.c4-node-header')!)
    return () => observer.disconnect()
  }, [nested, reportSize, element.id])

  return (
    <div
      ref={cardRef}
      data-semantic-expandable={data.semantic?.expandable || undefined}
      data-semantic-reveal={data.semantic ? data.semantic.reveal : undefined}
      data-semantic-label={labelOnly || undefined}
      data-playback-state={data.playbackState}
      {...techIconPending}
      className={`c4-node relative ${selected ? 'selected' : ''} ${isPerson ? 'c4-node-person' : ''}`}
      style={{
        ...(data.semantic && data.semantic.scale !== 1 ? {
          transform: `scale(${data.semantic.scale})`, transformOrigin: '0 0',
          width: data.semantic.width,
        } : {}),
        ['--semantic-content-opacity' as string]: summaryOpacity(data.semantic?.reveal ?? 0),
        background: resolvedTint,
        border: resolvedBorder,
        // Per-node tier color for selection halo, hover handles, and the
        // connection-target indicator. Cascades to children. Falls back to
        // the theme-wide selection color via the CSS rules.
        ['--node-glow' as string]: borderColor,
        ...(isPerson && { borderRadius: 999, padding: '20px 28px' }),
        ...(resolvedOpacity != null && { opacity: resolvedOpacity }),
      }}
      role="figure"
      aria-label={`${ariaPrefix}: ${element.name}${technology ? ` (${technology})` : ''}${element.description ? ` - ${element.description}` : ''}`}
      aria-selected={selected}
    >
      <StatusDot status={element.status} />
      {elementViolations.length > 0 && (
        <span
          className="c4-node-violation"
          role="img"
          aria-label={elementViolations.map((v) => v.message).join(' | ')}
          title={elementViolations.map((v) => v.message).join('\n')}
        >
          <AlertTriangle size={12} />
          {elementViolations.length > 1 && <span>{elementViolations.length}</span>}
        </span>
      )}

      {/* Row 1: icon + title + action buttons */}
      <div className="c4-node-header" style={{ display: 'flex', alignItems: 'center', gap: '8px', ...(titleScale !== 1 && { transform: `scale(${titleScale})`, transformOrigin: 'left top' }) }}>
        {isPerson ? (
          <span
            aria-hidden="true"
            style={{
              flexShrink: 0,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 26,
              height: 26,
              borderRadius: '50%',
              border: `1.5px solid ${resolvedTypeColor}`,
              background: `color-mix(in srgb, ${resolvedTypeColor} 18%, transparent)`,
              color: resolvedTypeColor,
            }}
          >
            {styleIconImg ?? (techIcon && techIconFill ? <TechIcon icon={techIcon} size={14} color={techIconFill} /> : <ResolvedIcon size={14} />)}
          </span>
        ) : styleIconImg ? (
          <span
            className="c4-node-style-icon"
            style={{
              flexShrink: 0,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 28,
              height: 28,
              borderRadius: 7,
              background: 'color-mix(in srgb, var(--canvas-bg, var(--color-bg-primary)) 62%, transparent)',
              border: `1px solid color-mix(in srgb, ${borderColor} 35%, transparent)`,
            }}
          >
            {styleIconImg}
          </span>
        ) : techIconSlug ? (
          <TechIconTile
            slug={techIconSlug}
            icon={techIcon}
            fill={techIconFill}
            borderColor={borderColor}
            placeholder={<ResolvedIcon size={16} aria-hidden="true" style={{ color: resolvedTypeColor }} />}
          />
        ) : (
          <ResolvedIcon size={16} aria-hidden="true" style={{ flexShrink: 0, color: resolvedTypeColor }} />
        )}
        <div style={{ flex: 1, minWidth: 0, ...(resolvedFontSize != null && { fontSize: `${resolvedFontSize}px` }) }}>
          <InlineName elementId={element.id} name={element.name} lineClamp={nameClamp} textColor={style?.color} />
        </div>
        {/* Outside .c4-node-actions on purpose — that container fades out until
            the node is hovered, and a lock nobody can see reads as Auto-arrange
            being broken. */}
        {hasDocs && (
          <span
            className="c4-node-lock"
            style={toEdge}
            role="img"
            aria-label={`${element.name} has documentation`}
            title="Has documentation — see the Docs tab"
          >
            <BookOpen size={11} />
          </span>
        )}
        {data.locked && (
          <span
            className="c4-node-lock"
            style={toEdge}
            role="img"
            aria-label={`${element.name} is locked in place`}
            title="Locked — Auto-arrange and dragging leave this where it is"
          >
            <Lock size={11} />
          </span>
        )}
        <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0, ...toEdge }} className="c4-node-actions">
          {viewCount > 1 && (
            <span
              className="c4-node-view-count nodrag"
              style={{ color: resolvedTypeColor }}
              title={`Appears in ${viewCount} views`}
              aria-label={`${element.name} appears in ${viewCount} views`}
            >
              {viewCount}×
            </span>
          )}
          {childCount !== undefined && (
            <ZoomButton element={element} typeColor={resolvedTypeColor} onDrillIn={onDrillIn} />
          )}
        </div>
      </div>

      {/* Row 2: description (hidden in compact mode) */}
      {desc && (nested || !isCompact) && (
        <p
          className={`c4-node-body ${descClamp ? `line-clamp-${descClamp}` : ''}`}
          style={{ visibility: nested && isCompact ? 'hidden' : undefined, fontSize: resolvedFontSize != null ? `${Math.round(resolvedFontSize * 0.78)}px` : 'var(--text-xs-plus)', color: style?.color ? `color-mix(in srgb, ${style.color} 70%, ${resolvedTint})` : borderColor, margin: '6px 0 0', lineHeight: '1.4' }}
        >
          {desc}
        </p>
      )}

      {/* Row 3: type chip + technology pills */}
      <div className="c4-node-body" style={{ display: 'flex', alignItems: 'center', gap: '4px', marginTop: '8px', flexWrap: 'wrap' }}>
        <span
          className="c4-type-chip"
          style={{
            background: `color-mix(in srgb, ${resolvedTypeColor} 12%, transparent)`,
            color: resolvedTypeColor,
          }}
        >
          {chipLabel}
        </span>
        {technology && (nested || !isCompact) && technology.split(',').map((t) => t.trim()).filter(Boolean).map((t) => (
          <span
            key={t}
            className="c4-type-chip"
            style={{
              background: `color-mix(in srgb, ${style?.color ?? 'var(--color-text-muted)'} 10%, transparent)`,
              color: style?.color ?? 'var(--color-text-muted)',
              visibility: nested && isCompact ? 'hidden' : undefined,
              fontWeight: 600,
              textTransform: 'none',
              letterSpacing: 'normal',
            }}
          >
            {t}
          </span>
        ))}
      </div>

      {/* Row 4: active Perspective Lens callout */}
      {matchedPerspective && !labelOnly && (
        <div
          className="c4-node-body c4-perspective-callout"
          data-perspective-badge={matchedPerspective.name}
          title={`${matchedPerspective.name}${matchedPerspective.value ? ` (${matchedPerspective.value})` : ''}${matchedPerspective.description ? `: ${matchedPerspective.description}` : ''}`}
          style={{
            marginTop: 8,
            padding: '5px 7px',
            borderRadius: 6,
            borderLeft: `2.5px solid ${perspectiveColor(matchedPerspective.name)}`,
            background: `color-mix(in srgb, ${perspectiveColor(matchedPerspective.name)} 14%, transparent)`,
            display: 'flex',
            flexDirection: 'column',
            gap: 2,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 10, fontWeight: 700, color: perspectiveColor(matchedPerspective.name) }}>
            <span style={{ textTransform: 'uppercase', letterSpacing: '0.05em' }}>{matchedPerspective.name}</span>
            {matchedPerspective.value && (
              <span
                style={{
                  marginLeft: 'auto',
                  padding: '1px 5px',
                  borderRadius: 4,
                  background: `color-mix(in srgb, ${perspectiveColor(matchedPerspective.name)} 22%, transparent)`,
                  fontWeight: 700,
                }}
              >
                {matchedPerspective.value}
              </span>
            )}
          </div>
          {matchedPerspective.description && (
            <span
              className="line-clamp-2"
              style={{
                fontSize: 11,
                lineHeight: 1.35,
                color: style?.color ?? 'var(--color-text-primary)',
              }}
            >
              {matchedPerspective.description}
            </span>
          )}
        </div>
      )}

      {labelOnly && <div className="c4-node-label" aria-hidden="true" style={{ color: style?.color ?? resolvedTypeColor }}>{element.name}</div>}
      {data.semantic?.expandable && <div className="semantic-frame" aria-hidden="true" style={{ position: 'absolute', inset: 7, border: `var(--zoom-inset-width, 1px) solid var(--zoom-inset-color, ${borderColor})`, borderRadius: isPerson ? 999 : 7, opacity: 'calc(var(--zoom-inset-opacity, .52) * var(--semantic-content-opacity, 1))', pointerEvents: 'none' }} />}
      <NodeHandles />
      {reasonLabel && (
        <span
          className="c4-highlight-label"
          style={{
            position: 'absolute',
            top: 'calc(100% + 6px)',
            left: '50%',
            transform: 'translateX(-50%)',
            padding: '2px 8px',
            borderRadius: 999,
            fontSize: 10,
            fontWeight: 600,
            letterSpacing: '0.02em',
            whiteSpace: 'nowrap',
            background: 'var(--canvas-selection, var(--color-accent))',
            color: 'var(--color-bg-primary, #0b0f17)',
            boxShadow: '0 1px 4px rgba(0,0,0,0.35)',
            pointerEvents: 'none',
            zIndex: 2,
          }}
          aria-label={`Match: ${reasonLabel}`}
        >
          {reasonLabel}
        </span>
      )}
    </div>
  )
}

/** Zoom button with hover card popover */
function ZoomButton({ element, typeColor, onDrillIn }: {
  element: C4NodeData['element']
  typeColor: string
  onDrillIn?: (id: string) => void
}) {
  const [hovered, setHovered] = useState(false)
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const show = useCallback(() => {
    if (hideTimer.current) { clearTimeout(hideTimer.current); hideTimer.current = null }
    setHovered(true)
  }, [])

  const scheduleHide = useCallback(() => {
    hideTimer.current = setTimeout(() => setHovered(false), 200)
  }, [])

  return (
    <div
      style={{ position: 'relative' }}
      onMouseEnter={show}
      onMouseLeave={scheduleHide}
    >
      <button
        className="c4-node-action-btn nodrag"
        style={{ color: typeColor }}
        onClick={(e) => { e.stopPropagation(); onDrillIn?.(element.id) }}
        aria-label={`Zoom into ${element.name}`}
      >
        <ZoomIn size={11} aria-hidden="true" />
      </button>
      {hovered && <ZoomHoverCard element={element} typeColor={typeColor} />}
    </div>
  )
}
