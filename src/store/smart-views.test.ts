// TEA-326: a view whose include is an expression keeps itself up to date.
// These drive the real store actions through a save and a reopen.
import { describe, it, expect, beforeEach } from 'vitest'
import { useWorkspaceStore } from './workspace'
import type { View } from '@/types/model'
import { parseDSL, serializeDSL } from '@/lib/dsl'

const DSL = `workspace {
    model {
        u = person "User"
        shop = softwareSystem "Shop" {
            web = container "Web" "" "React"
            api = container "API" "" "Java"
            db = container "DB" "" "PostgreSQL" {
                tags "Database"
            }
        }
        u -> web "Uses"
        web -> api "Calls"
        api -> db "Reads"
    }
    views {
        container shop "all" {
            include *
        }
        container shop "databases" {
            include element.tag==Database
            animation {
                db
            }
        }
        container shop "around" {
            include ->api->
        }
    }
}
`

const store = () => useWorkspaceStore.getState()
const ws = () => store().workspace!
const save = () => serializeDSL(ws())
const viewOf = (key: string, w = ws()): View => w.views.containerViews.find(v => v.key === key)!
const shown = (key: string, w = ws()) => viewOf(key, w).elements.map(e => e.id).sort()
const reopened = () => {
  const { workspace, errors } = parseDSL(save())
  expect(errors).toEqual([])
  return workspace
}

/** The trimmed include/exclude lines of the view whose header names `key`. */
function lines(dsl: string, key: string): string[] {
  const all = dsl.split('\n').map(l => l.trim())
  const start = all.findIndex(l => l.includes(`"${key}"`) && l.endsWith('{'))
  return all.slice(start + 1, all.indexOf('}', start)).filter(l => /^(include|exclude) /.test(l))
}

describe('smart views in the store (TEA-326)', () => {
  beforeEach(() => {
    store().loadWorkspace(parseDSL(DSL).workspace)
    store().setActiveView('all')
  })

  it('shows a new matching element in every view whose rule selects it, with no action', () => {
    const id = store().addContainer('shop', 'Cache', undefined, 'Database')
    expect(shown('databases')).toEqual(['cache', 'db'].sort())
    expect(viewOf('databases').elements.find(e => e.id === id)).toEqual({ id, viaRule: true })
    expect(lines(save(), 'databases')).toEqual(['include element.tag==Database'])
    expect(shown('databases', reopened())).toEqual(shown('databases'))
  })

  it('takes an element out once its rule no longer selects it, and undo brings it back', () => {
    store().updateElement('db', { tags: ['Element', 'Container'] })
    expect(shown('databases')).toEqual([])
    // The animation step left with it, so the save drops it too (TEA-411).
    expect(save()).not.toMatch(/animation/)
    store().undo()
    expect(shown('databases')).toEqual(['db'])
  })

  it('keeps an explicit removal across later edits and a reload', () => {
    store().toggleElementInView('databases', 'db')
    store().addContainer('shop', 'Cache', undefined, 'Database')
    expect(shown('databases')).toEqual(['cache'])
    expect(lines(save(), 'databases')).toEqual(['include element.tag==Database', 'exclude db'])
    expect(shown('databases', reopened())).toEqual(['cache'])
  })

  it('keeps an element the user added that no rule selects', () => {
    store().toggleElementInView('databases', 'web')
    store().updateElement('db', { tags: ['Element', 'Container'] })
    expect(shown('databases')).toEqual(['web'])
    expect(lines(save(), 'databases')).toEqual(['include element.tag==Database', 'include web'])
  })

  it('follows relationships for ->x-> and connects what arrives', () => {
    expect(shown('around')).toEqual(['api', 'db', 'web'])
    const id = store().addContainer('shop', 'Queue')
    expect(shown('around')).not.toContain(id)
    store().addRelationship('api', id, 'Publishes')
    expect(shown('around')).toContain(id)
    expect(viewOf('around').relationships.length).toBe(3)
    store().deleteRelationship(ws().model.relationships.find(r => r.destinationId === id)!.id)
    expect(shown('around')).not.toContain(id)
  })

  it('places an arriving element by auto-layout without moving pinned or locked neighbours', () => {
    store().setActiveView('databases')
    store().updateNodePosition('db', 40, 80)
    store().setElementsLocked('databases', ['db'], true)
    store().setActiveView('all')
    store().addContainer('shop', 'Cache', undefined, 'Database')
    const [db, cache] = ['db', 'cache'].map(id => viewOf('databases').elements.find(e => e.id === id)!)
    expect(db).toMatchObject({ x: 40, y: 80, pinned: true, locked: true })
    expect(cache.x).toBeUndefined()
    expect(cache.y).toBeUndefined()
  })

  it('freezes a smart view into the list it shows', () => {
    store().freezeViewRules('databases')
    expect(viewOf('databases').includeRules).toBeUndefined()
    expect(lines(save(), 'databases')).toEqual(['include db'])
    store().updateElement('web', { tags: ['Element', 'Container', 'Database'] })
    expect(shown('databases')).toEqual(['db'])
    store().undo()
    store().undo()
    expect(viewOf('databases').includeRules).toEqual(['element.tag==Database'])
  })

  it('adds and removes a rule, and the view follows', () => {
    store().addViewRule('databases', 'element.technology==Java')
    expect(shown('databases')).toEqual(['api', 'db'])
    store().addViewRule('databases', 'element.tag==Software System')
    expect(viewOf('databases').includeRules).toEqual(['element.tag==Database', 'element.technology==Java', '"element.tag==Software System"'])
    store().addViewRule('databases', 'not an expression')
    expect(viewOf('databases').includeRules).toHaveLength(3)
    store().removeViewRule('databases', 'element.technology==Java')
    expect(shown('databases')).toEqual(['db'])
    store().removeViewRule('databases', '"element.tag==Software System"')
    store().removeViewRule('databases', 'element.tag==Database')
    // Without rules nothing holds the element there.
    expect(shown('databases')).toEqual([])
  })

  it('follows a renamed element and freezes a rule whose element is deleted', () => {
    store().updateElementId('api', 'gateway')
    expect(viewOf('around').includeRules).toEqual(['->gateway->'])
    store().deleteElements(['gateway'])
    expect(viewOf('around').includeRules).toBeUndefined()
    expect(shown('around')).toEqual(['db', 'web'])
    expect(lines(save(), 'around')).toEqual(['include web', 'include db'])
  })

  it('follows a technology typed into the field, which shows it before the commit', () => {
    store().addViewRule('databases', 'element.technology==Go')
    store().updateElementLive('web', { technology: 'Go' })
    store().updateElementTechnology('web', 'Go')
    expect(shown('databases')).toEqual(['db', 'web'])
  })

  it('renames a tag in the rules that test it, so the view keeps what it shows', () => {
    store().addViewRule('around', 'element.tag==Legacy')
    store().updateElement('u', { tags: ['Element', 'Person', 'Legacy'] })
    expect(shown('around')).toContain('u')
    store().renameTag('Legacy', 'Old Stuff')
    expect(viewOf('around').includeRules).toEqual(['->api->', '"element.tag==Old Stuff"'])
    expect(shown('around')).toContain('u')
    expect(lines(save(), 'around')).toEqual(['include ->api->', 'include "element.tag==Old Stuff"'])
  })

  it('keeps a hand-placed position for an element that leaves and comes back', () => {
    store().setActiveView('databases')
    store().updateNodePosition('db', 111, 222)
    store().updateElement('db', { tags: ['Element', 'Container'] })
    store().updateElement('db', { tags: ['Element', 'Container', 'Database'] })
    expect(viewOf('databases').elements.find(e => e.id === 'db')).toMatchObject({ x: 111, y: 222 })
  })

  it('removes an exclude rule without touching an include rule of the same text', () => {
    store().loadWorkspace(parseDSL(DSL.replace('include *', 'include *\n            include element.tag==Database\n            exclude element.tag==Database')).workspace)
    store().removeViewRule('all', 'element.tag==Database', 'exclude')
    expect(viewOf('all').excludeRules).toBeUndefined()
    expect(viewOf('all').includeRules).toEqual(['element.tag==Database'])
  })

  it('keeps relationship rules when freezing, and an exclude where it was written', () => {
    const { workspace } = parseDSL(DSL.replace('include ->api->', 'include element.type==Container\n            exclude element.tag==Database\n            include element.technology==PostgreSQL\n            exclude relationship.tag==Async'))
    store().loadWorkspace(workspace)
    expect(shown('around')).toEqual(['api', 'db', 'web'])
    // An unrelated edit re-evaluates the rules in the order they were written.
    store().updateElement('u', { description: 'hello' })
    expect(shown('around')).toEqual(['api', 'db', 'web'])
    expect(lines(save(), 'around')).toEqual([
      'include element.type==Container', 'exclude element.tag==Database',
      'include element.technology==PostgreSQL', 'exclude relationship.tag==Async',
    ])
    store().freezeViewRules('around')
    expect(viewOf('around').excludeRules).toEqual(['relationship.tag==Async'])
    expect(lines(save(), 'around')).toEqual(['include web', 'include api', 'include db', 'exclude relationship.tag==Async'])
  })

  it('keeps `include *` where it was written among the rules, through an edit and a save', () => {
    const written = ['include element.tag==Zed', 'exclude element.technology==React', 'include *']
    const { workspace, errors } = parseDSL(DSL.replace('include ->api->', written.join('\n            ')))
    expect(errors).toEqual([])
    store().loadWorkspace(workspace)
    // The exclude is written before the wildcard, so it hides nothing of it.
    expect(shown('around')).toEqual(['api', 'db', 'u', 'web'])
    expect(lines(save(), 'around')).toEqual(written)
    // An unrelated edit re-evaluates the rules: Web must stay.
    store().addContainer('shop', 'Cache')
    expect(shown('around')).toEqual(['api', 'cache', 'db', 'u', 'web'])
    expect(lines(save(), 'around')).toEqual(written)
    expect(shown('around', reopened())).toEqual(shown('around'))
    // A rule added from the list goes after the wildcard, which keeps its place.
    store().addViewRule('around', 'element.tag==Database')
    expect(lines(save(), 'around')).toEqual([...written, 'include element.tag==Database'])
    // Dropping a rule before the wildcard keeps the rest in order.
    store().removeViewRule('around', 'element.tag==Zed')
    expect(lines(save(), 'around')).toEqual(['exclude element.technology==React', 'include *', 'include element.tag==Database'])
    expect(shown('around')).toContain('web')
    store().removeViewRule('around', '*')
    expect(viewOf('around').includeAllAt).toBeUndefined()
    expect(lines(save(), 'around')).toEqual(['exclude element.technology==React', 'include element.tag==Database'])
  })

  it('applies an exclude written after `include *`, and only that one', () => {
    const written = ['exclude element.tag==Database', 'include *', 'exclude element.technology==React']
    store().loadWorkspace(parseDSL(DSL.replace('include ->api->', written.join('\n            '))).workspace)
    expect(shown('around')).toEqual(['api', 'db', 'u'])
    store().updateElement('u', { description: 'hello' })
    expect(shown('around')).toEqual(['api', 'db', 'u'])
    expect(lines(save(), 'around')).toEqual(written)
  })
})
