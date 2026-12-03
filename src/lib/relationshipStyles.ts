import type { Relationship, RelationshipStyle } from '@/types/model'

/** The tag every relationship carries; its style is the workspace-wide base. */
export const RELATIONSHIP_BASE_TAG = 'Relationship'

/** Relationship style properties without the tag they are keyed by. */
export type RelationshipStyleProps = Omit<RelationshipStyle, 'tag'>

/**
 * What c4hero draws for a relationship's own state when no tag style says
 * otherwise: asynchronous interactions and Planned relationships are dashed,
 * Deprecated and Removed ones fade (TEA-410). Structurizr units (opacity
 * 0-100). The opacity here is the fade over a fully opaque base; in the
 * cascade it scales the base opacity rather than replacing it.
 */
export function implicitRelationshipStyle(
  rel: Pick<Relationship, 'status' | 'interactionStyle'>,
): RelationshipStyleProps {
  const layer: RelationshipStyleProps = {}
  if (rel.interactionStyle === 'Asynchronous' || rel.status === 'Planned') layer.dashed = true
  if (rel.status === 'Deprecated') layer.opacity = 78
  if (rel.status === 'Removed') layer.opacity = 55
  return layer
}

function cascade(
  tags: readonly string[],
  styles: readonly RelationshipStyle[],
  implicit: RelationshipStyleProps | undefined,
): RelationshipStyle | undefined {
  const byTag = new Map<string, RelationshipStyle>()
  for (const style of styles) byTag.set(style.tag, { ...byTag.get(style.tag), ...style })
  let matched: RelationshipStyle | undefined = byTag.get(RELATIONSHIP_BASE_TAG)
  if (implicit && Object.keys(implicit).length > 0) {
    const base = matched
    matched = { tag: RELATIONSHIP_BASE_TAG, ...base, ...implicit }
    // The fade multiplies with the base opacity, so on a faint base a Removed
    // line is still the faintest instead of jumping up to the fade's own value.
    if (implicit.opacity !== undefined) {
      matched.opacity = (relationshipCssOpacity(base) * 100 * implicit.opacity) / 100
    }
  }
  for (const tag of tags) {
    if (tag === RELATIONSHIP_BASE_TAG) continue
    const style = byTag.get(tag)
    if (style) matched = { ...matched, ...style }
  }
  return matched ? { ...matched } : undefined
}

/** The style a relationship gets from its tags alone. Cascade order follows
 *  Structurizr and mirrors getElementStyle: the built-in `Relationship` tag
 *  first, then the relationship's own tags in order, later tags winning. */
export function getRelationshipStyle(
  tags: readonly string[],
  styles: readonly RelationshipStyle[],
): RelationshipStyle | undefined {
  return cascade(tags, styles, undefined)
}

/**
 * The style a relationship is drawn with: one cascade, later layers winning.
 *
 *   1. the `Relationship` base style (workspace-wide default),
 *   2. the relationship's own state (implicitRelationshipStyle): the dash
 *      replaces the base value, the fade scales the base opacity (Deprecated
 *      is base x 0.78, Removed is base x 0.55),
 *   3. the styles of its own tags, in order.
 *
 * So a style aimed at a tag beats the lifecycle default (`dashed false` on a
 * `Legacy` tag keeps a Planned line solid, `opacity 100` makes a Removed one
 * fully opaque), while a global default such as
 * `relationship "Relationship" { dashed false }` never erases the Planned dash
 * or the Deprecated fade. Selection, playback and the highlighter recolour the
 * drawn line on top of this; they are view state, not style.
 */
export function resolveRelationshipStyle(
  rel: Pick<Relationship, 'status' | 'interactionStyle'> & { tags: readonly string[] },
  styles: readonly RelationshipStyle[],
): RelationshipStyle | undefined {
  return cascade(rel.tags, styles, implicitRelationshipStyle(rel))
}

/** Structurizr opacity (0-100) as CSS opacity (0-1); unset or invalid is 1. */
export function relationshipCssOpacity(style: RelationshipStyle | undefined): number {
  const value = style?.opacity
  if (value === undefined || !Number.isFinite(value)) return 1
  return Math.min(100, Math.max(0, value)) / 100
}

/**
 * Whether a style for `tag` would inherit an opacity below 100 from an earlier
 * rule: the `Relationship` base style, the lifecycle fade of a relationship
 * carrying the tag, or a tag earlier in that relationship's list. The style
 * editor stores an explicit `opacity 100` only then, so a tag can opt out of
 * an inherited fade while files with nothing to override stay clean.
 */
export function inheritsLowerRelationshipOpacity(
  tag: string,
  relationships: readonly (Pick<Relationship, 'status' | 'interactionStyle'> & { tags: readonly string[] })[],
  styles: readonly RelationshipStyle[],
): boolean {
  if (tag === RELATIONSHIP_BASE_TAG) return false
  if (relationshipCssOpacity(cascade([], styles, undefined)) < 1) return true
  return relationships.some((rel) => {
    const index = rel.tags.indexOf(tag)
    if (index < 0) return false
    const before = resolveRelationshipStyle({ ...rel, tags: rel.tags.slice(0, index) }, styles)
    return relationshipCssOpacity(before) < 1
  })
}
