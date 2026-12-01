import { memo } from 'react'
import { type NodeProps } from '@xyflow/react'
import type { InfrastructureNode as InfraNodeModel } from '@/types/model'
import { Server } from 'lucide-react'
import NodeHandles from './NodeHandles'
import TechIconTile from './TechIconTile'
import { useNodeTechIcon } from './useNodeTechIcon'
import { resolveTechIcon } from '@/lib/techIcons/registry'
import { useWorkspaceStore } from '@/store/workspace'
import { findPerspective, perspectiveColor } from '@/lib/perspectives'

const INFRA_COLOR = 'var(--color-type-infra, var(--color-text-muted))'
const INFRA_BORDER = 'var(--color-border-infra, var(--color-border))'

export interface InfrastructureNodeData {
  infra: InfraNodeModel
}

/** Deployment infrastructure node (load balancers, DNS, firewalls, …). Rendered
 *  with its own flat visual — it is not a C4 model element, so it does not go
 *  through BaseC4Node / the selection + inspector paths. */
function InfrastructureNode({ data }: NodeProps & { data: InfrastructureNodeData }) {
  const { infra } = data
  const activePerspective = useWorkspaceStore((s) => s.activePerspective)
  const matchedPerspective = findPerspective(infra.perspectives, activePerspective)
  const technology = infra.technology
  // Technology logo in place of the server glyph (TEA-383), as on C4 nodes.
  const iconSlug = resolveTechIcon(infra.properties, technology)
  const { icon, fill, pendingProps } = useNodeTechIcon(iconSlug, INFRA_COLOR)

  return (
    <div
      {...pendingProps}
      className="c4-node relative"
      style={{
        background: 'var(--color-tint-infra, var(--color-surface-2))',
        border: '2px dashed var(--color-border-infra, var(--color-border))',
        ['--node-glow' as string]: 'var(--color-type-infra, var(--color-text-muted))',
      }}
      role="figure"
      aria-label={`Infrastructure node: ${infra.name}${technology ? ` (${technology})` : ''}${infra.description ? ` - ${infra.description}` : ''}`}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
        {iconSlug
          ? <TechIconTile slug={iconSlug} icon={icon} fill={fill} borderColor={INFRA_BORDER} placeholder={<Server size={16} aria-hidden="true" style={{ color: INFRA_COLOR }} />} />
          : <Server size={16} aria-hidden="true" style={{ flexShrink: 0, color: INFRA_COLOR }} />}
        <div className="c4-node-name" style={{ flex: 1, minWidth: 0 }}>{infra.name}</div>
      </div>

      {infra.description && (
        <p
          className="line-clamp-3"
          style={{ fontSize: 'var(--text-xs-plus)', color: 'var(--color-text-muted)', margin: '6px 0 0', lineHeight: '1.4' }}
        >
          {infra.description}
        </p>
      )}

      <div style={{ display: 'flex', alignItems: 'center', gap: '4px', marginTop: '8px', flexWrap: 'wrap' }}>
        <span
          className="c4-type-chip"
          style={{
            background: 'color-mix(in srgb, var(--color-type-infra, var(--color-text-muted)) 12%, transparent)',
            color: 'var(--color-type-infra, var(--color-text-muted))',
          }}
        >
          Infrastructure
        </span>
        {technology && technology.split(',').map((t) => t.trim()).filter(Boolean).map((t) => (
          <span
            key={t}
            className="c4-type-chip"
            style={{
              background: 'color-mix(in srgb, var(--color-text-muted) 10%, transparent)',
              color: 'var(--color-text-muted)',
              fontWeight: 600,
              textTransform: 'none',
              letterSpacing: 'normal',
            }}
          >
            {t}
          </span>
        ))}
      </div>

      {matchedPerspective && (
        <div
          className="c4-perspective-callout"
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
            <span className="line-clamp-2" style={{ fontSize: 11, lineHeight: 1.35, color: 'var(--color-text-primary)' }}>
              {matchedPerspective.description}
            </span>
          )}
        </div>
      )}

      <NodeHandles />
    </div>
  )
}

export default memo(InfrastructureNode)
