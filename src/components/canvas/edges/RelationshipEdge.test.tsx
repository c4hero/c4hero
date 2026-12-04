import { fireEvent, render, screen } from '@testing-library/react'
import { Position } from '@xyflow/react'
import RelationshipEdge from './RelationshipEdge'
import { markerIdSuffix } from './edgeMarkers'
import { getEdgeLabelDensity, truncateEdgeLabel } from './relationshipEdgeLabels'
import { resolveRelationshipStyle } from '@/lib/relationshipStyles'
import type { RelationshipStyle } from '@/types/model'

vi.mock('@xyflow/react', async () => {
  const actual = await vi.importActual<typeof import('@xyflow/react')>('@xyflow/react')
  return {
    ...actual,
    BaseEdge: ({ id, path, markerStart, markerEnd, style }: { id: string; path: string; markerStart?: string; markerEnd?: string; style?: React.CSSProperties }) => (
      <path data-testid={id} d={path} markerStart={markerStart} markerEnd={markerEnd} style={style} />
    ),
    EdgeLabelRenderer: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    getStraightPath: () => ['M0,0 L100,0', 50, 0],
    getSmoothStepPath: () => ['M0,0 L100,0', 50, 0],
    getBezierPath: () => ['M0,0 L100,0', 50, 0],
  }
})

const relationship = {
  id: 'rel-1',
  sourceId: 'source',
  destinationId: 'target',
  description: 'Synchronizes customer profile changes across downstream systems',
  technology: 'KafkaProtocolBufferEnvelopeWithVersionNegotiation, MutualTLSCertificatePinning',
  tags: ['Relationship'],
  properties: {},
} as const

describe('RelationshipEdge density handling', () => {
  it('switches dense orthogonal labels into compact mode', () => {
    expect(getEdgeLabelDensity({
      lineStyle: 'Orthogonal',
      sourceX: 0,
      sourceY: 0,
      targetX: 120,
      targetY: 0,
      description: relationship.description,
      technologies: relationship.technology.split(', '),
      selected: false,
      hovered: false,
    })).toBe('compact')
  })

  it('keeps full labels when the edge is selected', () => {
    expect(getEdgeLabelDensity({
      lineStyle: 'Orthogonal',
      sourceX: 0,
      sourceY: 0,
      targetX: 120,
      targetY: 0,
      description: relationship.description,
      technologies: relationship.technology.split(', '),
      selected: true,
      hovered: false,
    })).toBe('full')
  })

  it('truncates compact previews with an ellipsis', () => {
    expect(truncateEdgeLabel('abcdefghijklmnopqrstuvwxyz', 10)).toBe('abcdefghi…')
  })

  it('renders compact previews and restores the full tooltip on hover', () => {
    const { container } = render(
      <svg>
        <RelationshipEdge
          id="edge-1"
          sourceX={0}
          sourceY={0}
          targetX={120}
          targetY={0}
          sourcePosition={Position.Right}
          targetPosition={Position.Left}
          selected={false}
          data={{ relationship: { ...relationship, lineStyle: 'Orthogonal' } }}
        />
      </svg>,
    )

    const label = container.querySelector('[data-label-density="compact"]') as HTMLElement | null
    expect(label).not.toBeNull()
    expect(label?.textContent).toContain('Synchronizes customer profile changes acr…')
    expect(label?.textContent).toContain('KafkaProtocolBuffer…')
    expect(label?.textContent).toContain('+1')
    expect(screen.queryByText(relationship.description)).toBeNull()

    const hoverPath = container.querySelector('path[stroke="transparent"]') as SVGPathElement | null
    expect(hoverPath).not.toBeNull()
    fireEvent.mouseEnter(hoverPath!)

    expect(screen.getAllByText(relationship.description).length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText('MutualTLSCertificatePinning').length).toBeGreaterThanOrEqual(1)
  })
})

describe('RelationshipEdge markers', () => {
  function renderEdge(props: { id?: string; selected?: boolean; color?: string; highlighted?: boolean }) {
    return render(
      <svg>
        <RelationshipEdge
          id={props.id ?? 'edge-1'}
          sourceX={0}
          sourceY={0}
          targetX={120}
          targetY={0}
          sourcePosition={Position.Right}
          targetPosition={Position.Left}
          selected={props.selected ?? false}
          data={{
            relationship,
            relationshipStyle: props.color ? { tag: 'Relationship', color: props.color } : undefined,
            highlighted: props.highlighted,
          }}
        />
      </svg>,
    )
  }

  function markerFills(container: HTMLElement, edgeId = 'edge-1') {
    const line = screen.getByTestId(edgeId)
    const arrowId = line.getAttribute('marker-end')!.match(/^url\(#(.+)\)$/)![1]
    const dotId = line.getAttribute('marker-start')!.match(/^url\(#(.+)\)$/)![1]
    const fill = (id: string) =>
      (container.querySelector(`marker[id="${id}"] > *`) as SVGElement | null)?.style.fill
    return { arrow: fill(arrowId), dot: fill(dotId) }
  }

  it('colors the arrowhead and start dot with the relationship color', () => {
    const { container } = renderEdge({ color: '#ff0000' })
    expect(markerFills(container)).toEqual({ arrow: 'rgb(255, 0, 0)', dot: 'rgb(255, 0, 0)' })
  })

  it('uses the theme edge color when the relationship has no color', () => {
    const { container } = renderEdge({})
    expect(markerFills(container).arrow).toBe('var(--canvas-edge, var(--color-edge))')
  })

  it('switches markers to the selection color when selected or highlighted', () => {
    const selected = renderEdge({ color: '#ff0000', selected: true })
    expect(markerFills(selected.container).arrow).toBe('var(--canvas-selection, var(--color-accent))')
    selected.unmount()
    const highlighted = renderEdge({ color: '#ff0000', highlighted: true })
    expect(markerFills(highlighted.container).arrow).toBe('var(--canvas-selection, var(--color-accent))')
  })

  it('gives each edge its own marker ids, safe for url(#...) references', () => {
    const { container } = renderEdge({ id: 'rel 1#2' })
    const markerEnd = screen.getByTestId('rel 1#2').getAttribute('marker-end')!
    expect(markerEnd).toMatch(/^url\(#c4-arrow-[A-Za-z0-9_-]+\)$/)
    expect(container.querySelectorAll('marker')).toHaveLength(2)
  })

  it('encodes edge ids injectively', () => {
    expect(markerIdSuffix('abc-1')).toBe('abc-1')
    expect(markerIdSuffix('rel#2')).not.toBe(markerIdSuffix('rel_23_2'))
    expect(markerIdSuffix('a b')).not.toBe(markerIdSuffix('a_b'))
  })
})

describe('RelationshipEdge lifecycle status', () => {
  function renderStatusEdge(
    relPatch: Partial<Omit<typeof relationship, 'tags'>> & { status?: string; description?: string; technology?: string; tags?: string[] } = {},
    styles: RelationshipStyle[] = [],
  ) {
    const rel = { ...relationship, description: 'Calls API', technology: 'HTTPS', ...relPatch }
    // The builder resolves the style (resolveRelationshipStyle); mirror it.
    const relStyle = resolveRelationshipStyle(rel, styles)
    return render(
      <svg>
        <RelationshipEdge
          id="edge-status"
          sourceX={0}
          sourceY={0}
          targetX={240}
          targetY={0}
          sourcePosition={Position.Right}
          targetPosition={Position.Left}
          selected={false}
          data={{
            relationship: rel,
            relationshipStyle: relStyle,
          }}
        />
      </svg>,
    )
  }

  it('renders no status dot when status is unset', () => {
    renderStatusEdge({ status: undefined })
    expect(screen.queryByTestId('relationship-status-dot')).toBeNull()
  })

  it('renders a themed status dot for built-in statuses and a deterministic hsl color for custom statuses', () => {
    const builtIn = renderStatusEdge({ status: 'Deprecated' })
    const dot = screen.getByTestId('relationship-status-dot')
    expect(dot.getAttribute('aria-label')).toBe('Status: Deprecated')
    expect(dot.getAttribute('style')).toContain('--color-status-deprecated')
    builtIn.unmount()

    renderStatusEdge({ status: 'Awaiting sign-off' })
    const customDot = screen.getByTestId('relationship-status-dot')
    expect(customDot.getAttribute('aria-label')).toBe('Status: Awaiting sign-off')
    expect(customDot.getAttribute('style')).not.toContain('--color-status-')
    expect(customDot.style.background).toBeTruthy()
  })

  it('shows a status indicator even when the relationship has no description or technology', () => {
    renderStatusEdge({ description: undefined, technology: undefined, status: 'Planned' })
    expect(screen.getByTestId('relationship-status-dot')).toBeTruthy()
    expect(screen.getByText('Planned')).toBeTruthy()
  })

  it('applies subtle semantic styling for Planned, Deprecated, and Removed while respecting explicit relationship styles', () => {
    const planned = renderStatusEdge({ status: 'Planned' })
    expect(screen.getByTestId('edge-status').style.strokeDasharray).not.toBe('')
    planned.unmount()

    // A workspace-wide default does not erase the Planned dash...
    const plannedBaseSolid = renderStatusEdge({ status: 'Planned' }, [{ tag: 'Relationship', dashed: false }])
    expect(screen.getByTestId('edge-status').style.strokeDasharray).not.toBe('')
    plannedBaseSolid.unmount()

    // ...but a style on the relationship's own tag does.
    const plannedSolidOverride = renderStatusEdge({ status: 'Planned', tags: ['Relationship', 'Legacy'] }, [{ tag: 'Legacy', dashed: false }])
    expect(screen.getByTestId('edge-status').style.strokeDasharray).toBe('')
    plannedSolidOverride.unmount()

    const deprecated = renderStatusEdge({ status: 'Deprecated' })
    expect(Number(screen.getByTestId('edge-status').style.opacity)).toBeCloseTo(0.78)
    deprecated.unmount()

    const removed = renderStatusEdge({ status: 'Removed' })
    expect(Number(screen.getByTestId('edge-status').style.opacity)).toBeCloseTo(0.55)
    expect(screen.getByText('Calls API').style.textDecoration).toBe('line-through')
    removed.unmount()

    // Structurizr opacity is 0-100; a tag style replaces the status fade.
    renderStatusEdge({ status: 'Removed', tags: ['Relationship', 'Legacy'] }, [{ tag: 'Legacy', opacity: 90 }])
    expect(Number(screen.getByTestId('edge-status').style.opacity)).toBeCloseTo(0.9)
  })

  it('includes the status in the hover tooltip', () => {
    const { container } = renderStatusEdge({ status: 'Proposed' })
    const hoverPath = container.querySelector('path[stroke="transparent"]') as SVGPathElement
    fireEvent.mouseEnter(hoverPath)
    expect(screen.getByText('Proposed')).toBeTruthy()
  })
})

describe('RelationshipEdge tag styles', () => {
  function renderStyled(style: RelationshipStyle | undefined, selected = false) {
    return render(
      <svg>
        <RelationshipEdge
          id="edge-styled"
          sourceX={0}
          sourceY={0}
          targetX={240}
          targetY={0}
          sourcePosition={Position.Right}
          targetPosition={Position.Left}
          selected={selected}
          data={{
            relationship: { ...relationship, description: 'Calls API', technology: 'HTTPS' },
            relationshipStyle: style,
          }}
        />
      </svg>,
    )
  }

  it('draws color, thickness, dash and opacity from the resolved style', () => {
    renderStyled({ tag: 'Sync', color: '#ff0000', thickness: 4, dashed: true, opacity: 50 })
    const line = screen.getByTestId('edge-styled')
    expect(line.style.stroke).toBe('rgb(255, 0, 0)')
    expect(line.style.strokeWidth).toBe('4')
    expect(line.style.strokeDasharray).not.toBe('')
    expect(Number(line.style.opacity)).toBeCloseTo(0.5)
  })

  it('falls back to the default width for a thickness that is not above zero', () => {
    renderStyled({ tag: 'Sync', thickness: 0 })
    expect(screen.getByTestId('edge-styled').style.strokeWidth).toBe('1.5')
  })

  it('stays solid at the default width without a style', () => {
    renderStyled(undefined)
    const line = screen.getByTestId('edge-styled')
    expect(line.style.strokeDasharray).toBe('')
    expect(line.style.strokeWidth).toBe('1.5')
    expect(Number(line.style.opacity)).toBe(1)
  })

  it('colours and sizes the description label like the line', () => {
    renderStyled({ tag: 'Sync', color: '#00ff00', fontSize: 16 })
    const label = screen.getByText('Calls API')
    expect(label.style.color).toBe('rgb(0, 255, 0)')
    expect(label.style.fontSize).toBe('16px')
  })

  it('lets the selection highlight win over the style colour', () => {
    renderStyled({ tag: 'Sync', color: '#ff0000', thickness: 4 }, true)
    const line = screen.getByTestId('edge-styled')
    expect(line.style.stroke).toBe('var(--canvas-selection, var(--color-accent))')
  })
})
