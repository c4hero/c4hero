// Merging a scan into an existing model: propose only what is new.

import { describe, it, expect } from 'vitest'
import { matchProposal, systemCandidates, normalizeName, type ScanProposal } from '.'
import type { Workspace, Container } from '@/types/model'

const container = (id: string, name: string, extra: Partial<Container> = {}): Container => ({
  id, type: 'container', name, tags: ['Element', 'Container'], properties: {}, components: [], ...extra,
})

function ws(containers: Container[], extraSystems: Workspace['model']['softwareSystems'] = []): Workspace {
  return {
    name: 'W',
    model: {
      people: [],
      softwareSystems: [
        { id: 'shop', type: 'softwareSystem', name: 'Shop', tags: [], properties: {}, containers },
        ...extraSystems,
      ],
      relationships: [{ id: 'r1', sourceId: 'webapp', destinationId: 'ordersdb', tags: [], properties: {} }],
      groups: [], deploymentEnvironments: [],
    },
    views: {
      systemLandscapeViews: [], systemContextViews: [], containerViews: [], componentViews: [],
      dynamicViews: [], deploymentViews: [], configuration: { styles: { elements: [], relationships: [] } },
    },
  }
}

const P: ScanProposal = {
  systemName: 'acme-shop',
  elements: [
    { key: 'web', kind: 'container', name: 'web', technology: 'TypeScript, Next.js', path: 'apps/web', tags: [], evidence: ['apps/web/package.json'], suggested: true, aliases: ['@acme/web'] },
    { key: 'api', kind: 'container', name: 'api', technology: 'Go', path: 'services/api', tags: [], evidence: ['services/api/go.mod'], suggested: true, aliases: [] },
    { key: 'pg', kind: 'datastore', name: 'PostgreSQL', technology: 'PostgreSQL', tags: ['Database'], evidence: ['docker-compose.yml'], suggested: true, aliases: ['db'] },
    { key: 'stripe', kind: 'external', name: 'Stripe', tags: [], evidence: ['apps/web/package.json'], suggested: true, aliases: [] },
  ],
  relationships: [
    { key: 'web->pg', sourceKey: 'web', destinationKey: 'pg', description: 'Reads from and writes to', evidence: ['x'] },
    { key: 'web->api', sourceKey: 'web', destinationKey: 'api', description: 'Uses', evidence: ['x'] },
  ],
}

describe('matchProposal', () => {
  it('without a workspace, everything is new', () => {
    const m = matchProposal(P, null)
    expect(m.system).toBeUndefined()
    expect(m.elements.every((e) => !e.existing)).toBe(true)
    expect(m.relationships.every((r) => !r.existing)).toBe(true)
  })

  it('matches by code location first, then name or alias, then infrastructure technology', () => {
    const model = ws([
      container('webapp', 'Storefront', { properties: { 'c4hero.path': 'apps/web' } }),
      container('ordersdb', 'Orders DB', { technology: 'PostgreSQL 16' }),
      container('API', 'API'),
    ], [{ id: 'stripe-sys', type: 'softwareSystem', name: 'Stripe', location: 'External', tags: [], properties: {}, containers: [] }])
    const m = matchProposal(P, model, { mode: 'existing', id: 'shop' })
    expect(m.system).toEqual({ id: 'shop', name: 'Shop', by: 'chosen' })
    expect(Object.fromEntries(m.elements.map((e) => [e.key, e.existing && [e.existing.id, e.existing.by]]))).toEqual({
      web: ['webapp', 'path'],
      api: ['API', 'name'],
      pg: ['ordersdb', 'technology'],
      stripe: ['stripe-sys', 'name'],
    })
    expect(m.elements.find((e) => e.key === 'web')!.existing!.path).toBe('apps/web')
    // web → ordersdb already exists; web → api does not.
    expect(m.relationships.map((r) => [r.key, r.existing])).toEqual([['web->pg', true], ['web->api', false]])
  })

  it('claims each existing element once', () => {
    const model = ws([container('a', 'web'), container('b', 'Postgres', { technology: 'PostgreSQL' }), container('c', 'Replica', { technology: 'PostgreSQL' })])
    const m = matchProposal({ ...P, elements: [...P.elements, { ...P.elements[0], key: 'web2' }] }, model, { mode: 'existing', id: 'shop' })
    expect(m.elements.find((e) => e.key === 'web')!.existing!.id).toBe('a')
    expect(m.elements.find((e) => e.key === 'web2')!.existing).toBeUndefined()
    // Two PostgreSQL containers: ambiguous, so no technology match.
    expect(m.elements.find((e) => e.key === 'pg')!.existing).toBeUndefined()
  })

  it('auto-picks the system that already holds this repo’s code locations, else one named like the repo', () => {
    const byPath = ws([container('x', 'X', { properties: { 'c4hero.path': 'services/api' } })])
    expect(matchProposal(P, byPath).system).toEqual({ id: 'shop', name: 'Shop', by: 'path' })
    const byName = ws([], [{ id: 'acme', type: 'softwareSystem', name: 'Acme Shop', tags: [], properties: {}, containers: [] }])
    expect(matchProposal(P, byName).system).toEqual({ id: 'acme', name: 'Acme Shop', by: 'name' })
    expect(matchProposal(P, ws([])).system).toBeUndefined()
  })

  it('does not auto-pick a system on the repository root path alone', () => {
    // Every single-package repo records `.`, so it can't identify the repo.
    const root: ScanProposal = { ...P, elements: [{ ...P.elements[0], key: 'root', name: 'other', path: '.', aliases: [] }], relationships: [] }
    const model = ws([container('x', 'First repo', { properties: { 'c4hero.path': '.' } })])
    expect(matchProposal(root, model).system).toBeUndefined()
  })

  it('honours an explicit new-system or unknown target', () => {
    const model = ws([container('x', 'web', { properties: { 'c4hero.path': 'apps/web' } })])
    const fresh = matchProposal(P, model, { mode: 'new' })
    expect(fresh.system).toBeUndefined()
    expect(fresh.elements.filter((e) => e.kind !== 'external').every((e) => !e.existing)).toBe(true)
    expect(matchProposal(P, model, { mode: 'existing', id: 'gone' }).system).toBeUndefined()
  })

  it('lists internal systems only as targets', () => {
    const model = ws([], [{ id: 'ext', type: 'softwareSystem', name: 'Ext', location: 'External', tags: [], properties: {}, containers: [] }])
    expect(systemCandidates(model)).toEqual([{ id: 'shop', name: 'Shop' }])
    expect(systemCandidates(null)).toEqual([])
    expect(normalizeName('Acme-Shop API!')).toBe('acmeshopapi')
  })
})
