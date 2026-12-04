import { memo, useMemo, useState } from 'react'
import {
  BaseEdge,
  EdgeLabelRenderer,
  getSmoothStepPath,
  getBezierPath,
  getStraightPath,
  type EdgeProps,
} from '@xyflow/react'
import type { Relationship, RelationshipStyle } from '@/types/model'
import { CENTER_SLOT, handleSlot } from '../handleSlots'
import { snapToNode } from './edgeAnchors'
import { getEdgeLabelDensity, truncateEdgeLabel } from './relationshipEdgeLabels'
import { markerIdSuffix } from './edgeMarkers'
import { useWorkspaceStore } from '@/store/workspace'
import { findPerspective, perspectiveBadgeText, perspectiveColor } from '@/lib/perspectives'
import { statusColor } from '@/lib/elementStatus'
import { relationshipCssOpacity } from '@/lib/relationshipStyles'
import type { PlaybackElementState } from '@/lib/flowPlayback'
import { CornerUpLeft } from 'lucide-react'

interface RelationshipEdgeData {
  sourceScale?: number
  targetScale?: number
  semanticZIndex?: number
  semanticAlpha?: number
  relationship: Relationship
  /** The resolved style: tag cascade plus lifecycle/interaction defaults
   *  (resolveRelationshipStyle). Selection and playback draw on top. */
  relationshipStyle?: RelationshipStyle
  /** Dynamic views: the ordered interaction sequence label ("1", "2", …). */
  order?: string
  /** Dynamic views: per-step description overriding the model relationship's. */
  stepDescription?: string
  /** Tech-filter highlight; the CSS recolors the line, so the markers follow. */
  highlighted?: boolean
  /** Dynamic view Flow Playback state when playback is active. */
  playbackState?: PlaybackElementState
  /** Static-view build-up: the step being shown completes this arrow, so its
   *  label fades in with it (TEA-412). */
  buildUpNew?: boolean
  /** Dynamic views: a response step travelling back over a relationship. It
   *  gets its own curved lane, a dotted line and an open arrowhead so it never
   *  sits on top of the request it answers. */
  response?: boolean
  /** Dynamic views: branch letter of a parallel step ("a", "b"…), shown in
   *  Flow Playback so each edge matches its caption row. */
  lane?: string
  /** `include *` views: an arrow Structurizr implies from `relationship`
   *  between the elements the view shows instead of its own ends. It is
   *  drawn exactly like the relationship, as Structurizr draws it (#230). */
  implied?: boolean
}

const FULL_LABEL_MAX_WIDTH = 200
const COMPACT_LABEL_MAX_WIDTH = 148
const COMPACT_DESCRIPTION_MAX_CHARS = 42
const COMPACT_TECH_CHIP_LIMIT = 1

// React Flow places edge endpoints at the outer edge of handles, which
// extend past the node border (handles are centered on the border via CSS
// translate). Pull endpoints inward so arrows connect at the node border.
const SRC_OFFSET = 4  // 8px source handle / 2
const TGT_OFFSET = 7  // 14px target handle / 2


const EDGE_COLOR = 'var(--canvas-edge, var(--color-edge))'
const SELECTION_COLOR = 'var(--canvas-selection, var(--color-accent))'

function RelationshipEdge({
  id,
  sourceX: rawSrcX,
  sourceY: rawSrcY,
  targetX: rawTgtX,
  targetY: rawTgtY,
  sourcePosition,
  targetPosition,
  sourceHandleId,
  data,
  selected,
  style: edgeStyle,
}: EdgeProps & { data?: RelationshipEdgeData }) {
  const relationship = data?.relationship
  const relStyle = data?.relationshipStyle
  const activePerspective = useWorkspaceStore((s) => s.activePerspective)
  const matchedPerspective = findPerspective(relationship?.perspectives, activePerspective)
  const semanticScale = Math.min(data?.sourceScale ?? 1, data?.targetScale ?? 1)
  const order = data?.order
  // Dynamic-view steps may override the model relationship's description.
  const effectiveDescription = data?.stepDescription ?? relationship?.description
  const emphasized = !!selected
  const lineStyle = relationship?.lineStyle
  const status = relationship?.status
  const statusTint = status ? statusColor(status) : undefined

  const [sourceX, sourceY] = snapToNode(rawSrcX, rawSrcY, sourcePosition, sourceHandleId && handleSlot(sourceHandleId) !== CENTER_SLOT ? 3 : SRC_OFFSET, data?.sourceScale ?? 1)
  const [targetX, targetY] = snapToNode(rawTgtX, rawTgtY, targetPosition, TGT_OFFSET, data?.targetScale ?? 1)

  // Choose path function based on lineStyle
  let edgePath: string
  let labelX: number
  let labelY: number

  if (lineStyle === 'Straight') {
    [edgePath, labelX, labelY] = getStraightPath({
      sourceX, sourceY, targetX, targetY,
    })
  } else if (lineStyle === 'Orthogonal') {
    [edgePath, labelX, labelY] = getSmoothStepPath({
      sourceX, sourceY, targetX, targetY,
      sourcePosition, targetPosition,
      borderRadius: 20,
    })
  } else {
    // Default: Curved (bezier)
    [edgePath, labelX, labelY] = getBezierPath({
      sourceX, sourceY, targetX, targetY,
      sourcePosition, targetPosition,
    })
  }

  // A response step usually travels back between the same two elements as
  // its request. Bow it out to the right of its direction of travel so the
  // two arrows, and their labels, never sit on top of each other.
  const isResponse = data?.response === true
  if (isResponse) {
    const dx = targetX - sourceX
    const dy = targetY - sourceY
    const len = Math.hypot(dx, dy) || 1
    const nx = -dy / len
    const ny = dx / len
    const bow = Math.max(120, Math.min(200, len * 0.6)) * semanticScale
    const cx = (sourceX + targetX) / 2 + nx * bow
    const cy = (sourceY + targetY) / 2 + ny * bow
    edgePath = `M ${sourceX},${sourceY} Q ${cx},${cy} ${targetX},${targetY}`
    // The label sits on the outside of the arc's apex, clear of the request's.
    const labelPush = 24 * semanticScale
    labelX = 0.25 * sourceX + 0.5 * cx + 0.25 * targetX + nx * labelPush
    labelY = 0.25 * sourceY + 0.5 * cy + 0.25 * targetY + ny * labelPush
  }

  // Apply style from RelationshipStyle if available
  const playbackState = data?.playbackState
  const isPlaybackActive = playbackState === 'active'
  const isPlaybackVisited = playbackState === 'visited'
  const playbackOverlayOpacity = playbackState === 'inactive' ? 0.45 : isPlaybackVisited ? 0.9 : 1
  const strokeColor = (emphasized || isPlaybackActive) ? SELECTION_COLOR : (relStyle?.color ?? EDGE_COLOR)
  // Markers are defined per edge, inside the edge layer, so they match the
  // line's color and travel with the subtree image export clones (#207).
  const markerColor = (data?.highlighted || isPlaybackActive) ? SELECTION_COLOR : strokeColor
  const markerSuffix = markerIdSuffix(id)
  const arrowId = `c4-arrow-${markerSuffix}`
  const dotId = `c4-dot-${markerSuffix}`
  const baseThickness = relStyle?.thickness !== undefined && Number.isFinite(relStyle.thickness) && relStyle.thickness > 0
    ? relStyle.thickness
    : 1.5
  const strokeWidth = (isPlaybackActive ? Math.max(2.6, baseThickness + 1) : emphasized ? 2 : baseThickness) * semanticScale
  // Dash and opacity come resolved from the style cascade, which already
  // folds in lifecycle status and interaction style (resolveRelationshipStyle).
  // Selection, playback and the highlighter recolour the line on top.
  const isDashed = relStyle?.dashed === true
  const labelFontSize = relStyle?.fontSize !== undefined && Number.isFinite(relStyle.fontSize) && relStyle.fontSize > 0
    ? relStyle.fontSize
    : undefined
  const openArrowId = `c4-open-arrow-${markerSuffix}`
  const lane = playbackState ? data?.lane : undefined
  const orderChipText = order ? (isPlaybackVisited ? '\u2713' : `${order}${lane ?? ''}`) : undefined
  const orderChip = order ? (
    <span
      aria-label={`Step ${order}`}
      data-step-chip={order}
      data-playback-state={playbackState}
      style={{
        minWidth: 18,
        height: 18,
        padding: '0 5px',
        boxSizing: 'border-box',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
        borderRadius: 999,
        fontSize: 10,
        fontWeight: 700,
        lineHeight: 1,
        fontVariantNumeric: 'tabular-nums',
        background: (emphasized || isPlaybackActive)
          ? SELECTION_COLOR
          : isPlaybackVisited ? 'var(--color-surface-3)' : EDGE_COLOR,
        color: isPlaybackVisited ? 'var(--color-text-secondary)' : 'var(--color-bg-primary, #0b0f17)',
        transition: 'background 0.18s ease',
      }}
    >
      {orderChipText}
    </span>
  ) : null

  const [hovered, setHovered] = useState(false)
  const technologyTokens = useMemo(
    () => relationship?.technology?.split(',').map((t) => t.trim()).filter(Boolean) ?? [],
    [relationship?.technology],
  )
  const labelDensity = getEdgeLabelDensity({
    lineStyle,
    sourceX,
    sourceY,
    targetX,
    targetY,
    description: effectiveDescription,
    technologies: technologyTokens,
    selected: emphasized,
    hovered,
  })
  const compactTechnologyTokens = technologyTokens.slice(0, COMPACT_TECH_CHIP_LIMIT)
  const hiddenTechnologyCount = Math.max(0, technologyTokens.length - compactTechnologyTokens.length)
  const descriptionText = effectiveDescription
    ? (labelDensity === 'compact'
        ? truncateEdgeLabel(effectiveDescription, COMPACT_DESCRIPTION_MAX_CHARS)
        : effectiveDescription)
    : undefined
  const labelMaxWidth = labelDensity === 'compact' ? COMPACT_LABEL_MAX_WIDTH : FULL_LABEL_MAX_WIDTH

  return (
    <>
      <defs>
        <marker
          id={arrowId}
          viewBox="0 0 10 10"
          refX="10"
          refY="5"
          markerWidth={8}
          markerHeight={8}
          orient="auto-start-reverse"
        >
          <path d="M 0 0 L 10 5 L 0 10 z" style={{ fill: markerColor }} />
        </marker>
        {/* A response has no start dot; it ends in an open arrowhead instead. */}
        {isResponse ? (
          <marker
            id={openArrowId}
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth={9}
            markerHeight={9}
            orient="auto-start-reverse"
          >
            <path d="M 1 1 L 9 5 L 1 9" fill="none" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" style={{ stroke: markerColor }} />
          </marker>
        ) : (
          <marker
            id={dotId}
            viewBox="0 0 10 10"
            refX="5"
            refY="5"
            markerWidth={6}
            markerHeight={6}
          >
            <circle cx="5" cy="5" r="4" style={{ fill: markerColor }} />
          </marker>
        )}
      </defs>
      {/* Invisible wider path for easier hover targeting */}
      <path
        d={edgePath}
        fill="none"
        stroke="transparent"
        strokeWidth={20 * semanticScale}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        style={{ pointerEvents: 'stroke' }}
      />
      <BaseEdge
        id={id}
        path={edgePath}
        interactionWidth={20 * semanticScale}
        style={{
          stroke: strokeColor,
          strokeWidth,
          strokeDasharray: isResponse
            ? `${2 * semanticScale} ${4 * semanticScale}`
            : isDashed ? `${6 * semanticScale} ${4 * semanticScale}` : undefined,
          strokeLinecap: isResponse ? 'round' : undefined,
          ...edgeStyle,
          opacity: Number(edgeStyle?.opacity ?? 1) * relationshipCssOpacity(relStyle) * (data?.semanticAlpha ?? 1),
        }}
        markerStart={isResponse ? undefined : `url(#${dotId})`}
        markerEnd={`url(#${isResponse ? openArrowId : arrowId})`}
      />
      {/* Dynamic-view step number with no label to sit in: a chip on the edge. */}
      {order && !(effectiveDescription || relationship?.technology || status || matchedPerspective) && (
        <EdgeLabelRenderer>
          <div
            className="nodrag nopan"
            data-playback-state={playbackState}
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px) scale(${semanticScale})`,
              opacity: (data?.semanticAlpha ?? 1) * playbackOverlayOpacity,
              zIndex: isPlaybackActive ? (data?.semanticZIndex ?? 0) + 10 : data?.semanticZIndex,
              display: 'flex',
              alignItems: 'center',
              gap: 4,
              borderRadius: 999,
              boxShadow: isPlaybackActive
                ? '0 0 0 3px color-mix(in srgb, var(--canvas-selection, var(--color-accent)) 35%, transparent)'
                : '0 1px 3px rgba(0,0,0,0.35)',
              pointerEvents: 'none',
              transition: 'opacity 0.18s ease',
            }}
          >
            {orderChip}
          </div>
        </EdgeLabelRenderer>
      )}
      {/* Label — shown when description, technology, status, or an active perspective match is present */}
      {(effectiveDescription || relationship?.technology || status || matchedPerspective) && (
        <EdgeLabelRenderer>
          <div
            className="nodrag nopan pointer-events-auto"
            data-label-density={labelDensity}
            data-relationship-label={id}
            data-relationship-description={effectiveDescription ?? ''}
            data-relationship-technology={relationship?.technology ?? ''}
            data-relationship-status={status ?? undefined}
            data-playback-state={playbackState}
            data-build-new={data?.buildUpNew ? '' : undefined}
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px) scale(${semanticScale})`,
              opacity: (data?.semanticAlpha ?? 1) * playbackOverlayOpacity,
              pointerEvents: data?.semanticAlpha === 0 ? 'none' : undefined,
              zIndex: isPlaybackActive ? (data?.semanticZIndex ?? 0) + 10 : data?.semanticZIndex,
              maxWidth: labelMaxWidth,
              padding: labelDensity === 'compact' ? '3px 7px' : '4px 8px',
              borderRadius: 10,
              background: 'color-mix(in srgb, var(--canvas-bg, var(--color-bg-primary)) 82%, transparent)',
              border: isPlaybackActive
                ? `1px ${isResponse ? 'dashed' : 'solid'} color-mix(in srgb, var(--canvas-selection, var(--color-accent)) 55%, transparent)`
                : isResponse ? '1px dashed color-mix(in srgb, var(--canvas-label-muted, var(--color-text-muted)) 45%, transparent)' : undefined,
              boxShadow: '0 1px 2px color-mix(in srgb, black 12%, transparent)',
              textAlign: 'center',
              lineHeight: 1.3,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: labelDensity === 'compact' ? 3 : 4,
              overflowWrap: 'anywhere',
              wordBreak: 'break-word',
              transition: 'opacity 0.18s ease',
            }}
          >
            {(orderChip || descriptionText || isResponse || (status && statusTint)) && (
              <span style={{ display: 'flex', alignItems: 'center', gap: 5, maxWidth: '100%', minWidth: 0 }}>
                {orderChip}
                {isResponse && (
                  <CornerUpLeft
                    size={11}
                    aria-label="Response"
                    style={{ flexShrink: 0, color: 'var(--canvas-label-muted, var(--color-text-muted))' }}
                  />
                )}
                {descriptionText ? (
                  <span
                    className="text-[11px]"
                    title={labelDensity === 'compact' ? relationship?.description : undefined}
                    style={{
                      // Structurizr colours the description with the line.
                      color: relStyle?.color ?? 'var(--canvas-label-color, var(--color-text-secondary))',
                      ...(labelFontSize !== undefined && { fontSize: labelFontSize }),
                      overflowWrap: 'anywhere',
                      wordBreak: 'break-word',
                      maxWidth: '100%',
                      ...(status === 'Removed' ? { textDecoration: 'line-through', opacity: 0.75 } : {}),
                      ...(status ? { display: 'inline-flex', alignItems: 'center', gap: 5 } : {}),
                    }}
                  >
                    {status && statusTint && (
                      <span
                        data-testid="relationship-status-dot"
                        data-status={status}
                        title={status}
                        role="img"
                        aria-label={`Status: ${status}`}
                        style={{
                          width: 7,
                          height: 7,
                          borderRadius: '50%',
                          background: statusTint,
                          border: '1px solid rgba(255,255,255,0.2)',
                          flexShrink: 0,
                        }}
                      />
                    )}
                    {descriptionText}
                  </span>
                ) : status && statusTint && (
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                      fontSize: 10,
                      fontWeight: 600,
                      color: 'var(--canvas-label-color, var(--color-text-secondary))',
                      ...(status === 'Removed' ? { textDecoration: 'line-through', opacity: 0.75 } : {}),
                    }}
                  >
                    <span
                      data-testid="relationship-status-dot"
                      data-status={status}
                      title={status}
                      role="img"
                      aria-label={`Status: ${status}`}
                      style={{
                        width: 7,
                        height: 7,
                        borderRadius: '50%',
                        background: statusTint,
                        border: '1px solid rgba(255,255,255,0.2)',
                        flexShrink: 0,
                      }}
                    />
                    {status}
                  </span>
                )}
              </span>
            )}
            {technologyTokens.length > 0 && (
              <div style={{ display: 'flex', gap: 3, flexWrap: 'wrap', justifyContent: 'center', maxWidth: '100%', minWidth: 0 }}>
                {(labelDensity === 'compact' ? compactTechnologyTokens : technologyTokens).map((t) => (
                  <span
                    key={t}
                    className="c4-type-chip"
                    title={labelDensity === 'compact' ? t : undefined}
                    style={{
                      background: 'color-mix(in srgb, var(--canvas-label-muted, var(--color-text-muted)) 10%, transparent)',
                      color: 'var(--canvas-label-muted, var(--color-text-muted))',
                      fontWeight: 600,
                      textTransform: 'none',
                      letterSpacing: 'normal',
                      maxWidth: '100%',
                      minWidth: 0,
                      whiteSpace: 'normal',
                      overflowWrap: 'anywhere',
                      wordBreak: 'break-word',
                    }}
                  >
                    {labelDensity === 'compact' ? truncateEdgeLabel(t, 20) : t}
                  </span>
                ))}
                {labelDensity === 'compact' && hiddenTechnologyCount > 0 && (
                  <span
                    className="c4-type-chip"
                    title={technologyTokens.slice(COMPACT_TECH_CHIP_LIMIT).join(', ')}
                    style={{
                      background: 'color-mix(in srgb, var(--canvas-label-muted, var(--color-text-muted)) 7%, transparent)',
                      color: 'var(--canvas-label-muted, var(--color-text-muted))',
                      fontWeight: 600,
                      textTransform: 'none',
                      letterSpacing: 'normal',
                    }}
                  >
                    +{hiddenTechnologyCount}
                  </span>
                )}
              </div>
            )}
            {matchedPerspective && (
              <span
                data-perspective-badge={matchedPerspective.name}
                title={`${matchedPerspective.name}${matchedPerspective.value ? ` (${matchedPerspective.value})` : ''}${matchedPerspective.description ? `: ${matchedPerspective.description}` : ''}`}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  padding: '1px 6px',
                  borderRadius: 999,
                  fontSize: 10,
                  fontWeight: 600,
                  background: `color-mix(in srgb, ${perspectiveColor(matchedPerspective.name)} 18%, transparent)`,
                  border: `1px solid color-mix(in srgb, ${perspectiveColor(matchedPerspective.name)} 45%, transparent)`,
                  color: perspectiveColor(matchedPerspective.name),
                  maxWidth: '100%',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                <span style={{ width: 5, height: 5, borderRadius: '50%', background: perspectiveColor(matchedPerspective.name), flexShrink: 0 }} />
                {perspectiveBadgeText(matchedPerspective, 32)}
              </span>
            )}
          </div>
        </EdgeLabelRenderer>
      )}
      {/* Hover tooltip */}
      {hovered && relationship && (
        <EdgeLabelRenderer>
          <div
            className="nodrag nopan pointer-events-none"
            style={{
              position: 'absolute',
              transform: `translate(-50%, -100%) translate(${labelX}px, ${labelY - 20}px)`,
              background: 'var(--glass-bg-heavy)',
              border: '1px solid var(--color-border)',
              borderRadius: 'var(--radius-md)',
              padding: '6px 10px',
              maxWidth: 240,
              zIndex: 100,
              backdropFilter: 'blur(8px)',
            }}
          >
            {effectiveDescription && (
              <div className="text-[11px] font-medium" style={{ color: 'var(--color-text-primary)' }}>
                {order ? `${order}. ${effectiveDescription}` : effectiveDescription}
              </div>
            )}
            {status && statusTint && (
              <div className="flex items-center gap-1.5 mt-1 text-[10px] font-medium" style={{ color: 'var(--color-text-secondary)' }}>
                <span
                  style={{
                    width: 7,
                    height: 7,
                    borderRadius: '50%',
                    background: statusTint,
                    border: '1px solid rgba(255,255,255,0.2)',
                    flexShrink: 0,
                  }}
                />
                <span>{status}</span>
              </div>
            )}
            {technologyTokens.length > 0 && (
              <div style={{ display: 'flex', gap: 3, flexWrap: 'wrap', marginTop: 3, maxWidth: '100%', minWidth: 0 }}>
                {technologyTokens.map((t) => (
                  <span
                    key={t}
                    className="c4-type-chip"
                    style={{
                      background: 'color-mix(in srgb, var(--color-text-muted) 12%, transparent)',
                      color: 'var(--color-text-muted)',
                      fontWeight: 600,
                      textTransform: 'none',
                      letterSpacing: 'normal',
                      maxWidth: '100%',
                      minWidth: 0,
                      whiteSpace: 'normal',
                      overflowWrap: 'anywhere',
                      wordBreak: 'break-word',
                    }}
                  >
                    {t}
                  </span>
                ))}
              </div>
            )}
            {relationship.tags.filter(t => t !== 'Relationship').length > 0 && (
              <div className="flex flex-wrap gap-1 mt-1">
                {relationship.tags.filter(t => t !== 'Relationship').map(tag => (
                  <span
                    key={tag}
                    className="c4-type-chip"
                    style={{
                      background: 'var(--color-surface-3)',
                      color: 'var(--color-text-muted)',
                      fontWeight: 600,
                      textTransform: 'none',
                      letterSpacing: 'normal',
                    }}
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}
            {relationship.perspectives && relationship.perspectives.length > 0 && (
              <div className="mt-1.5 space-y-1 border-t pt-1.5" style={{ borderColor: 'var(--color-border)' }}>
                {relationship.perspectives.map((p) => (
                  <div key={p.name} className="text-[10px] leading-snug" style={{ color: 'var(--color-text-secondary)' }}>
                    <span style={{ fontWeight: 700, color: perspectiveColor(p.name) }}>{p.name}</span>
                    {p.value && <span style={{ marginLeft: 4, fontWeight: 600, color: 'var(--color-text-primary)' }}>({p.value})</span>}
                    {p.description && <span>: {p.description}</span>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  )
}

export default memo(RelationshipEdge)
