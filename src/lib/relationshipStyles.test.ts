import { describe, it, expect } from 'vitest'
import type { RelationshipStyle } from '@/types/model'
import {
  getRelationshipStyle,
  implicitRelationshipStyle,
  inheritsLowerRelationshipOpacity,
  relationshipCssOpacity,
  resolveRelationshipStyle,
} from './relationshipStyles'
import { getRelationshipStyle as exportedFromBuilders } from '@/components/canvas/canvasBuilders'

describe('getRelationshipStyle', () => {
  it('is exported from canvasBuilders too', () => {
    expect(exportedFromBuilders).toBe(getRelationshipStyle)
  })

  it('starts from the built-in Relationship style and lets custom tags override it', () => {
    const styles: RelationshipStyle[] = [
      { tag: 'Async', color: '#ff0000', dashed: true },
      { tag: 'Relationship', color: '#707070', thickness: 2 },
    ]
    // Declared after Async in the styles block, but the base tag still applies first.
    expect(getRelationshipStyle(['Relationship', 'Async'], styles)).toEqual({ tag: 'Async', color: '#ff0000', thickness: 2, dashed: true })
  })

  it('applies custom tags in the relationship tag order, later tags winning', () => {
    const styles: RelationshipStyle[] = [
      { tag: 'B', color: '#0000ff' },
      { tag: 'A', color: '#ff0000', thickness: 4 },
    ]
    expect(getRelationshipStyle(['Relationship', 'A', 'B'], styles)).toMatchObject({ color: '#0000ff', thickness: 4 })
    expect(getRelationshipStyle(['Relationship', 'B', 'A'], styles)).toMatchObject({ color: '#ff0000', thickness: 4 })
  })

  it('merges duplicate entries for one tag and ignores styles for tags the relationship lacks', () => {
    const styles: RelationshipStyle[] = [
      { tag: 'A', color: '#ff0000' },
      { tag: 'Other', thickness: 9 },
      { tag: 'A', dashed: true },
    ]
    expect(getRelationshipStyle(['A'], styles)).toEqual({ tag: 'A', color: '#ff0000', dashed: true })
    expect(getRelationshipStyle(['Relationship'], styles)).toBeUndefined()
  })
})

describe('implicitRelationshipStyle', () => {
  it('dashes asynchronous and Planned relationships and fades Deprecated and Removed ones', () => {
    expect(implicitRelationshipStyle({ interactionStyle: 'Asynchronous' })).toEqual({ dashed: true })
    expect(implicitRelationshipStyle({ status: 'Planned' })).toEqual({ dashed: true })
    expect(implicitRelationshipStyle({ status: 'Deprecated' })).toEqual({ opacity: 78 })
    expect(implicitRelationshipStyle({ status: 'Removed' })).toEqual({ opacity: 55 })
    expect(implicitRelationshipStyle({ status: 'Live', interactionStyle: 'Synchronous' })).toEqual({})
  })
})

describe('resolveRelationshipStyle', () => {
  const base: RelationshipStyle = { tag: 'Relationship', dashed: false, opacity: 100, color: '#707070' }

  it('keeps the lifecycle default over the workspace-wide base style', () => {
    expect(resolveRelationshipStyle({ tags: ['Relationship'], status: 'Planned' }, [base])).toMatchObject({ dashed: true, color: '#707070' })
    expect(resolveRelationshipStyle({ tags: ['Relationship'], status: 'Deprecated' }, [base])).toMatchObject({ opacity: 78 })
    expect(resolveRelationshipStyle({ tags: ['Relationship'], interactionStyle: 'Asynchronous' }, [base])).toMatchObject({ dashed: true })
  })

  it('lets a style on the relationship’s own tag beat the lifecycle default', () => {
    const styles: RelationshipStyle[] = [base, { tag: 'Legacy', dashed: false, opacity: 40 }]
    expect(resolveRelationshipStyle({ tags: ['Relationship', 'Legacy'], status: 'Planned' }, styles)).toMatchObject({ dashed: false })
    expect(resolveRelationshipStyle({ tags: ['Relationship', 'Legacy'], status: 'Removed' }, styles)).toMatchObject({ opacity: 40 })
  })

  it('scales the base opacity by the lifecycle fade instead of replacing it', () => {
    const faint: RelationshipStyle[] = [{ tag: 'Relationship', opacity: 40 }]
    const live = resolveRelationshipStyle({ tags: ['Relationship'] }, faint)!.opacity!
    const deprecated = resolveRelationshipStyle({ tags: ['Relationship'], status: 'Deprecated' }, faint)!.opacity!
    const removed = resolveRelationshipStyle({ tags: ['Relationship'], status: 'Removed' }, faint)!.opacity!
    expect(live).toBe(40)
    expect(deprecated).toBeCloseTo(31.2)
    expect(removed).toBeCloseTo(22)
    // With no base opacity the fade is the plain default.
    expect(resolveRelationshipStyle({ tags: ['Relationship'], status: 'Removed' }, [])).toMatchObject({ opacity: 55 })
  })

  it('is undefined when nothing styles the relationship', () => {
    expect(resolveRelationshipStyle({ tags: ['Relationship'] }, [])).toBeUndefined()
  })

  it('does not mutate the stored styles', () => {
    const styles: RelationshipStyle[] = [{ tag: 'Relationship', color: '#707070' }]
    resolveRelationshipStyle({ tags: ['Relationship'], status: 'Planned' }, styles)
    expect(styles).toEqual([{ tag: 'Relationship', color: '#707070' }])
  })
})

describe('inheritsLowerRelationshipOpacity', () => {
  const rels = [
    { tags: ['Relationship', 'Critical'], status: 'Deprecated' },
    { tags: ['Relationship', 'Faint', 'Late'] },
    { tags: ['Relationship', 'Plain'] },
  ]

  it('is true under a faint base style, a lifecycle fade or a fainter earlier tag', () => {
    expect(inheritsLowerRelationshipOpacity('Unused', [], [{ tag: 'Relationship', opacity: 40 }])).toBe(true)
    expect(inheritsLowerRelationshipOpacity('Critical', rels, [])).toBe(true)
    expect(inheritsLowerRelationshipOpacity('Late', rels, [{ tag: 'Faint', opacity: 30 }])).toBe(true)
  })

  it('is false when nothing lower is inherited, and always for the base tag', () => {
    expect(inheritsLowerRelationshipOpacity('Plain', rels, [{ tag: 'Faint', opacity: 30 }])).toBe(false)
    expect(inheritsLowerRelationshipOpacity('Faint', rels, [{ tag: 'Late', opacity: 30 }])).toBe(false)
    expect(inheritsLowerRelationshipOpacity('Relationship', rels, [{ tag: 'Relationship', opacity: 40 }])).toBe(false)
  })
})

describe('relationshipCssOpacity', () => {
  it('converts Structurizr 0-100 to CSS 0-1, clamping and defaulting to 1', () => {
    expect(relationshipCssOpacity({ tag: 'x', opacity: 55 })).toBeCloseTo(0.55)
    expect(relationshipCssOpacity({ tag: 'x', opacity: 140 })).toBe(1)
    expect(relationshipCssOpacity({ tag: 'x', opacity: -3 })).toBe(0)
    expect(relationshipCssOpacity({ tag: 'x', opacity: Number.NaN })).toBe(1)
    expect(relationshipCssOpacity(undefined)).toBe(1)
  })
})
