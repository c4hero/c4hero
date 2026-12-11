import { describe, it, expect } from 'vitest'
import { TEMPLATES } from './templateCatalog'
import { exampleLinkName, hasExampleLink, parseExampleLink, resolveExampleView, isUntouchedExample } from './exampleLink'
import { createMicroservicesTemplate, createBigBankSample, createBlankWorkspace } from '@/lib/templates'

describe('example links (TEA-421)', () => {
  it('names each built-in example by its filename without .dsl', () => {
    expect(TEMPLATES.map(exampleLinkName)).toEqual(['big-bank', 'microservices', 'monolith', 'event-driven'])
  })

  it('reads the example name', () => {
    expect(parseExampleLink('?example=microservices')).toEqual({ template: 'microservices.dsl', view: null, zoom: false })
  })

  it('reads the name in any case and ignores surrounding space', () => {
    expect(parseExampleLink('?example=%20Big-Bank%20')?.template).toBe('big-bank.dsl')
  })

  it('reads the view', () => {
    expect(parseExampleLink('?example=big-bank&view=Containers')?.view).toBe('Containers')
  })

  it('turns Zoom on only for zoom=1', () => {
    expect(parseExampleLink('?example=monolith&zoom=1')?.zoom).toBe(true)
    expect(parseExampleLink('?example=monolith&zoom=0')?.zoom).toBe(false)
    expect(parseExampleLink('?example=monolith&zoom=yes')?.zoom).toBe(false)
    expect(parseExampleLink('?example=monolith')?.zoom).toBe(false)
  })

  it('returns null for an unknown or empty name, which falls back to the first run', () => {
    expect(parseExampleLink('?example=nope')).toBeNull()
    expect(parseExampleLink('?example=')).toBeNull()
    expect(parseExampleLink('?example=big-bank.dsl')).toBeNull()
    expect(parseExampleLink('')).toBeNull()
  })

  it('tells a link with any example name apart from no link', () => {
    expect(hasExampleLink('?example=nope')).toBe(true)
    expect(hasExampleLink('?example=')).toBe(true)
    expect(hasExampleLink('?new=1')).toBe(false)
    expect(hasExampleLink('')).toBe(false)
  })

  it('resolves a view key exactly, then in any case', () => {
    const ws = createBigBankSample()
    expect(resolveExampleView(ws, 'Containers')).toBe('Containers')
    expect(resolveExampleView(ws, 'signin')).toBe('SignIn')
  })

  it('resolves no view for an unknown or missing one, so the default stays', () => {
    const ws = createMicroservicesTemplate()
    expect(resolveExampleView(ws, 'Components')).toBeNull()
    expect(resolveExampleView(ws, null)).toBeNull()
  })

  it('recognises an untouched example, even after a round trip through JSON', () => {
    const ws = JSON.parse(JSON.stringify(createMicroservicesTemplate()))
    ws.views.containerViews[0].elements.reverse()
    expect(isUntouchedExample(ws)).toBe(true)
  })

  it('does not count an edited example or another workspace as untouched', () => {
    const edited = createMicroservicesTemplate()
    edited.model.people[0].name = 'Someone else'
    expect(isUntouchedExample(edited)).toBe(false)
    expect(isUntouchedExample(createBlankWorkspace())).toBe(false)
  })
})
