import { describe, it, expect } from 'vitest'
import { drawableStyleIcon, resolveNodeIcon } from './nodeIcon'

const PNG = 'data:image/png;base64,iVBORw0KGgo='

describe('drawableStyleIcon', () => {
  it('accepts embedded images only', () => {
    expect(drawableStyleIcon(PNG)).toBe(PNG)
    expect(drawableStyleIcon('  DATA:image/svg+xml;utf8,<svg/>  ')).toBe('DATA:image/svg+xml;utf8,<svg/>')
    expect(drawableStyleIcon('https://example.com/icon.png')).toBeUndefined()
    expect(drawableStyleIcon('icons/db.png')).toBeUndefined()
    expect(drawableStyleIcon('data:text/html,<script>')).toBeUndefined()
    expect(drawableStyleIcon('')).toBeUndefined()
    expect(drawableStyleIcon(undefined)).toBeUndefined()
  })
})

describe('resolveNodeIcon precedence', () => {
  it('1. an explicit c4hero.icon logo wins over the style icon', () => {
    expect(resolveNodeIcon({ properties: { 'c4hero.icon': 'redis' }, technology: 'PostgreSQL', styleIcon: PNG }))
      .toEqual({ kind: 'tech', slug: 'redis' })
  })

  it('1. c4hero.icon none hides every icon, the style icon included', () => {
    expect(resolveNodeIcon({ properties: { 'c4hero.icon': 'none' }, technology: 'PostgreSQL', styleIcon: PNG }))
      .toEqual({ kind: 'none' })
  })

  it('2. the tag style icon beats the technology auto-match', () => {
    expect(resolveNodeIcon({ properties: {}, technology: 'PostgreSQL', styleIcon: PNG }))
      .toEqual({ kind: 'style', src: PNG })
  })

  it('3. the technology auto-match applies when there is no drawable style icon', () => {
    expect(resolveNodeIcon({ properties: {}, technology: 'PostgreSQL', styleIcon: 'https://example.com/db.png' }))
      .toEqual({ kind: 'tech', slug: 'postgresql' })
    expect(resolveNodeIcon({ properties: {}, technology: 'PostgreSQL', styleIcon: PNG, styleIconFailed: true }))
      .toEqual({ kind: 'tech', slug: 'postgresql' })
  })

  it('4. falls back to nothing (the type glyph)', () => {
    expect(resolveNodeIcon({ properties: undefined, technology: undefined, styleIcon: undefined })).toEqual({ kind: 'none' })
  })

  it('treats an unknown pinned slug like no pin', () => {
    expect(resolveNodeIcon({ properties: { 'c4hero.icon': 'not-a-logo' }, technology: undefined, styleIcon: PNG }))
      .toEqual({ kind: 'style', src: PNG })
  })
})
