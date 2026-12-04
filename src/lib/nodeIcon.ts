// Which icon a C4 node shows next to its name (TEA-254).
//
// Two features can put an icon there: a Structurizr element style `icon`
// (tag-scoped, part of the DSL `styles` block) and c4hero's technology logos
// (TEA-381: a per-element `c4hero.icon` property, else auto-detected from the
// technology string). Structurizr draws a style icon inside the element box
// and has no technology logos, so the two never meet there. In c4hero they
// share one slot, in this order:
//
//   1. The element's own `c4hero.icon` choice: a logo slug shows that logo,
//      `none` shows no icon at all (the type glyph).
//   2. The tag style `icon`, when it is an embedded image.
//   3. The technology logo auto-detected from the technology string.
//   4. The type glyph (or the shape glyph).
//
// Only embedded images (`data:image/...`) are drawn. The app's Content
// Security Policy blocks remote images, so a URL or file path icon stays in
// the DSL for Structurizr but is not fetched or drawn here.

import { resolveTechIcon, isTechIconSlug, TECH_ICON_PROPERTY, TECH_ICON_NONE, type TechIconSlug } from './techIcons/registry'

/** The style icon when c4hero can draw it, else undefined. */
export function drawableStyleIcon(icon: string | undefined): string | undefined {
  const value = icon?.trim()
  if (!value) return undefined
  return /^data:image\//i.test(value) ? value : undefined
}

export type NodeIcon =
  | { kind: 'style'; src: string }
  | { kind: 'tech'; slug: TechIconSlug }
  | { kind: 'none' }

/** Resolve the icon slot. `styleIconFailed` drops a style icon whose image
 *  could not be decoded, so the node falls through to the next source. */
export function resolveNodeIcon({
  properties,
  technology,
  styleIcon,
  styleIconFailed = false,
}: {
  properties: Record<string, string> | undefined
  technology: string | undefined
  styleIcon: string | undefined
  styleIconFailed?: boolean
}): NodeIcon {
  const pinned = properties?.[TECH_ICON_PROPERTY]?.trim().toLowerCase()
  if (pinned === TECH_ICON_NONE) return { kind: 'none' }
  if (isTechIconSlug(pinned)) return { kind: 'tech', slug: pinned }
  const src = styleIconFailed ? undefined : drawableStyleIcon(styleIcon)
  if (src) return { kind: 'style', src }
  const slug = resolveTechIcon(properties, technology)
  return slug ? { kind: 'tech', slug } : { kind: 'none' }
}
