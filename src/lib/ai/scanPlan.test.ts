// A reviewed scan proposal → EditPlan, and that plan through applyEditPlan.

import { describe, it, expect } from 'vitest'
import { scanRepository, memoryTree, matchProposal, type MatchedProposal } from '@/lib/repoScan'
import { POLYGLOT_REPO } from '@/lib/testing/repoScanFixtures'
import { scanToEditPlan, defaultSelection, relationshipReady, locatable, newElements, newRelationships } from './scanPlan'
import { applyEditPlan, type EditActions } from './operations'
import type { Workspace } from '@/types/model'

const EMPTY: Workspace = {
  name: 'W',
  model: { people: [], softwareSystems: [], relationships: [], groups: [], deploymentEnvironments: [] },
  views: {
    systemLandscapeViews: [], systemContextViews: [], containerViews: [], componentViews: [],
    dynamicViews: [], deploymentViews: [], configuration: { styles: { elements: [], relationships: [] } },
  },
}

async function polyglot(ws: Workspace = EMPTY): Promise<MatchedProposal> {
  const { proposal } = await scanRepository(memoryTree('acme-shop', POLYGLOT_REPO))
  return matchProposal(proposal, ws)
}

/** A recording fake of the store actions. */
function recorder() {
  const calls: string[] = []
  let n = 0
  const actions: EditActions = {
    addPerson: () => `p${n++}`,
    addSoftwareSystem: (name, external) => { calls.push(`system ${name}${external ? ' (external)' : ''}`); return `s${n++}` },
    addContainer: (parent, name) => { calls.push(`container ${name} in ${parent}`); return `c${n++}` },
    addComponent: () => `x${n++}`,
    addRelationship: (s, d, desc, tech) => { calls.push(`rel ${s}->${d} ${desc}${tech ? ` [${tech}]` : ''}`); return `r${n++}` },
    updateElement: (id, patch) => { calls.push(`update ${id} ${JSON.stringify(patch)}`) },
    updateRelationship: () => {},
    deleteElement: () => {},
    addView: () => 'v',
  }
  return { actions, calls }
}

describe('scanToEditPlan', () => {
  it('selects suggested elements and every new relationship by default', async () => {
    const m = await polyglot()
    const sel = defaultSelection(m)
    expect(newElements(m).filter((e) => sel.has(e.key)).map((e) => e.name)).toEqual([
      'web', 'Gateway', 'orders', 'api', 'billing', 'acme-worker', 'PostgreSQL', 'Redis', 'Apache Kafka', 'Stripe',
    ])
    expect(newRelationships(m).every((r) => sel.has(r.key))).toBe(true)
  })

  it('builds a plan: one new system, containers with technology/tags/code path, ready relationships only', async () => {
    const m = await polyglot()
    const plan = scanToEditPlan(m, defaultSelection(m))
    const ops = plan.operations
    expect(ops[0]).toEqual({ op: 'addSoftwareSystem', ref: 'scan:system', name: 'acme-shop' })
    expect(ops.find((o) => o.op === 'addContainer' && o.name === 'web')).toEqual({
      op: 'addContainer', ref: 'scan:unit:apps/web:node', parent: 'scan:system', name: 'web',
      technology: 'TypeScript, Next.js', description: 'Storefront', codePath: 'apps/web',
    })
    expect(ops.find((o) => o.op === 'addContainer' && o.name === 'PostgreSQL')).toMatchObject({ tags: ['Database'], technology: 'PostgreSQL' })
    expect(ops.find((o) => o.op === 'addSoftwareSystem' && o.name === 'Stripe')).toMatchObject({ external: true })
    // web → ui needs the (unselected) ui library; adminer → PostgreSQL needs adminer.
    const rels = ops.filter((o) => o.op === 'addRelationship')
    expect(rels).toHaveLength(m.relationships.length - 4) // web→ui, Gateway→Shared, billing→common, adminer→PostgreSQL
    for (const r of rels) if (r.op === 'addRelationship') expect(r.source.startsWith('scan:')).toBe(true)
  })

  it('reports relationship readiness from the selection', async () => {
    const m = await polyglot()
    const webUi = m.relationships.find((r) => r.key.endsWith('->unit:packages/ui:node'))!
    expect(relationshipReady(m, webUi, defaultSelection(m))).toBe(false)
    const sel = defaultSelection(m)
    sel.add('unit:packages/ui:node')
    expect(relationshipReady(m, webUi, sel)).toBe(true)
    expect(relationshipReady(m, { ...webUi, sourceKey: 'missing' }, sel)).toBe(false)
  })

  it('applies a partial selection through applyEditPlan with nothing skipped', async () => {
    const m = await polyglot()
    const sel = new Set(['unit:apps/web:node', 'compose:|db', 'unit:apps/web:node->compose:|db', 'unit:apps/web:node->infra:stripe'])
    // A key for an edge the scan never proposed (web → PostgreSQL) and an edge
    // whose other end is unselected (web → Stripe) both add nothing.
    const plan = scanToEditPlan(m, sel)
    const { actions, calls } = recorder()
    const result = applyEditPlan(plan, actions, EMPTY)
    expect(result.skippedCount).toBe(0)
    expect(calls).toEqual([
      'system acme-shop',
      'container web in s0',
      'update c1 {"description":"Storefront","technology":"TypeScript, Next.js","codePath":"apps/web"}',
      'container PostgreSQL in s0',
      'update c2 {"technology":"PostgreSQL","tags":["Element","Container","Database"]}',
    ])
  })

  it('adds into an existing system, links to existing elements and offers to record their code location', async () => {
    const ws: Workspace = {
      ...EMPTY,
      model: {
        ...EMPTY.model,
        softwareSystems: [{
          id: 'shop', type: 'softwareSystem', name: 'Acme Shop', tags: [], properties: {},
          containers: [{ id: 'api', type: 'container', name: 'API', tags: [], properties: {}, components: [] }],
        }],
      },
    }
    const m = await polyglot(ws)
    expect(m.system?.id).toBe('shop')
    expect(locatable(m).map((e) => e.existing!.id)).toEqual(['api'])
    const sel = defaultSelection(m)
    expect(sel.has('path:unit:services/api:go')).toBe(true)
    const plan = scanToEditPlan(m, sel)
    expect(plan.operations.some((o) => o.op === 'addSoftwareSystem' && o.name === 'acme-shop')).toBe(false)
    expect(plan.operations).toContainEqual({ op: 'updateElement', id: 'api', codePath: 'services/api' })
    expect(plan.operations).toContainEqual({ op: 'addRelationship', source: 'api', destination: 'scan:compose:|db', description: 'Reads from and writes to', technology: 'github.com/jackc/pgx/v5' })
    expect(plan.operations.filter((o) => o.op === 'addContainer').every((o) => o.op === 'addContainer' && o.parent === 'shop')).toBe(true)
    const { actions, calls } = recorder()
    expect(applyEditPlan(plan, actions, ws).skippedCount).toBe(0)
    expect(calls).toContain('update api {"codePath":"services/api"}')
  })

  it('offers, but does not pre-select, replacing a code location the user already recorded', async () => {
    const ws: Workspace = {
      ...EMPTY,
      model: {
        ...EMPTY.model,
        softwareSystems: [{
          id: 'shop', type: 'softwareSystem', name: 'Acme Shop', tags: [], properties: {},
          containers: [{ id: 'api', type: 'container', name: 'API', tags: [], properties: { 'c4hero.path': 'services/api-v1' }, components: [] }],
        }],
      },
    }
    const m = await polyglot(ws)
    expect(locatable(m).map((e) => e.existing!.id)).toEqual(['api'])
    const sel = defaultSelection(m)
    expect(sel.has('path:unit:services/api:go')).toBe(false)
    expect(scanToEditPlan(m, sel).operations.some((o) => o.op === 'updateElement' && o.id === 'api')).toBe(false)
    sel.add('path:unit:services/api:go')
    expect(scanToEditPlan(m, sel).operations).toContainEqual({ op: 'updateElement', id: 'api', codePath: 'services/api' })
  })

  it('adds no system when only external systems are selected', async () => {
    const m = await polyglot()
    expect(scanToEditPlan(m, new Set(['infra:stripe'])).operations).toEqual([
      { op: 'addSoftwareSystem', ref: 'scan:infra:stripe', name: 'Stripe', external: true },
    ])
    expect(scanToEditPlan(m, new Set()).operations).toEqual([])
  })
})
