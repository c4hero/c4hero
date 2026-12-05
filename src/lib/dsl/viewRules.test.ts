// TEA-326: include expressions are rules the view keeps. Which elements each
// form selects was checked against the Structurizr CLI export (see the
// TEA-326 block of structurizr-conformance.test.ts); these pin the evaluator
// and the parse/save round trip without the CLI.
import { describe, it, expect } from 'vitest'
import { parseDSL, serializeDSL } from '@/lib/dsl'
import { lex } from './lexer'
import type { View, Workspace } from '@/types/model'
import { evaluateRule, isExpression, renameInRule, renameTagInRule, ruleElements, ruleIdentifiers, ruleText } from './viewRules'

const DSL = `workspace {
    model {
        u = person "User"
        partner = person "Partner" "" "External"
        shop = softwareSystem "Shop" {
            web = container "Web" "" "React"
            api = container "API" "" "Java" {
                tags "Backend,Core"
                ctrl = component "Controller" "" "Spring"
            }
            db = container "DB" "" "PostgreSQL" {
                tags "Database"
                properties {
                    tier data
                }
            }
        }
        mail = softwareSystem "Mail" {
            tags "External"
            smtp = container "SMTP" "" "Java"
        }
        u -> web "Uses"
        web -> api "Calls"
        api -> db "Reads"
        api -> smtp "Sends"
    }
    views {
        container shop "databases" {
            include element.tag==Database
            autolayout lr
        }
    }
}
`

const parsed = (dsl = DSL) => {
  const result = parseDSL(dsl)
  expect(result.errors).toEqual([])
  return result.workspace
}

function view(ws: Workspace, key: string): View {
  return [...ws.views.systemLandscapeViews, ...ws.views.systemContextViews, ...ws.views.containerViews, ...ws.views.componentViews]
    .find(v => v.key === key)!
}

const containerView = (ws: Workspace) => view(ws, 'databases')
const shown = (v: View) => v.elements.map(e => e.id).sort()

/** The trimmed body lines of the `databases` view, as a save writes them
 *  (the serializer re-formats the rest of the file). */
function viewBody(dsl: string): string[] {
  const all = dsl.split('\n').map(l => l.trim())
  const start = all.findIndex(l => l.startsWith('container shop "databases"'))
  return all.slice(start + 1, all.indexOf('}', start))
}

describe('isExpression', () => {
  it('tells expressions from identifiers as Structurizr does', () => {
    for (const word of ['element.tag==A', 'ELEMENT.TYPE==container', '->api->', 'api->', '->api', 'element.properties[x]==y', 'relationship==*', 'a->b', 'element!=web']) {
      expect([word, isExpression(word)]).toEqual([word, true])
    }
    for (const word of ['api', 'shop.api', 'element', 'Element Name']) {
      expect([word, isExpression(word)]).toEqual([word, false])
    }
  })
})

describe('evaluateRule', () => {
  const ws = parsed()
  const v = containerView(ws)
  const run = (raw: string) => evaluateRule(ws.model, v, raw)

  it('matches the element type case-insensitively, and only types the view can hold', () => {
    expect(run('element.type==Container')).toEqual(['web', 'api', 'db', 'smtp'])
    expect(run('element.type==container')).toEqual(['web', 'api', 'db', 'smtp'])
    // A container view never holds a component, nor its own software system.
    expect(run('element.type==Component')).toEqual([])
    expect(run('element.type==SoftwareSystem')).toEqual(['mail'])
    expect(run('element.type==Custom')).toEqual([])
    expect(run('element.type==Spaceship')).toBeNull()
  })

  it('matches every listed tag, case-sensitively, including the External tag a location saves as', () => {
    expect(run('element.tag==Database')).toEqual(['db'])
    expect(run('element.tag==database')).toEqual([])
    expect(run('element.tag==Backend,Core')).toEqual(['api'])
    expect(run('element.tag==Backend,Database')).toEqual([])
    expect(run('element.tag==External')).toEqual(['partner', 'mail'])
    expect(run('element.tag==Element')).toEqual(['u', 'partner', 'web', 'api', 'db', 'mail', 'smtp'])
    expect(run('element.tag!=Database')).toEqual(['u', 'partner', 'web', 'api', 'mail', 'smtp'])
  })

  it('matches technology exactly, and != only among elements that have one', () => {
    expect(run('element.technology==Java')).toEqual(['api', 'smtp'])
    expect(run('element.technology==java')).toEqual([])
    expect(run('element.technology!=Java')).toEqual(['web', 'db'])
  })

  it('matches parent, property, and afferent/efferent couplings', () => {
    expect(run('element.parent==shop')).toEqual(['web', 'api', 'db'])
    expect(run('element.parent==ghost')).toBeNull()
    expect(run('element.properties[tier]==data')).toEqual(['db'])
    expect(run('->api')).toEqual(['api', 'web'])
    // Implied relationships count: api -> smtp implies api -> mail, and
    // software systems come before containers.
    expect(run('api->')).toEqual(['api', 'mail', 'db', 'smtp'])
    expect(run('element==->db->')).toEqual(['db', 'api'])
    expect(run('->element.tag==Database')).toEqual(['db', 'api'])
  })

  it('combines two operands with && and ||, as Structurizr reads them', () => {
    expect(run('"element.type==Container && element.tag==Backend"')).toEqual(['api'])
    expect(run('"element.tag==Database || element.technology==React"')).toEqual(['db', 'web'])
    expect(run('"element.tag==Database || element!=web"')).toBeNull()
  })

  it('leaves relationship expressions, element!= and other view types unevaluated', () => {
    expect(run('relationship.tag==Async')).toBeNull()
    expect(run('a->b')).toBeNull()
    expect(run('element!=web')).toBeNull()
    // A pair whose end is an element expression selects relationships.
    expect(run('"element.tag!=Nope -> *"')).toBeNull()
    expect(run('element.tag==')).toBeNull()
    expect(run('element==api')).toEqual(['api'])
    expect(evaluateRule(ws.model, { ...v, type: 'deployment' }, 'element.tag==Database')).toBeNull()
  })

  it('subtracts exclude expressions from what the rules add', () => {
    expect(ruleElements(ws.model, { ...v, includeRules: ['element.type==Container'], excludeRules: ['element.parent==mail'] }))
      .toEqual(['web', 'api', 'db'])
  })
})

describe('rule identifiers', () => {
  it('finds the identifiers an expression names, and renames them in place', () => {
    const ws = parsed()
    expect(ruleIdentifiers('element.parent==shop')).toEqual([{ ref: 'shop', start: 16 }])
    expect(ruleIdentifiers('->api->').map(r => r.ref)).toEqual(['api'])
    expect(ruleIdentifiers('element.type==Container && element.parent==shop').map(r => r.ref)).toEqual(['shop'])
    expect(renameInRule(ws.model, 'element.parent==shop', 'shop', 'store')).toBe('element.parent==store')
    expect(renameInRule(ws.model, '"element.type==Container && element.parent==shop"', 'shop', 'store'))
      .toBe('"element.type==Container && element.parent==store"')
    expect(renameInRule(ws.model, '->api->', 'api', 'gateway')).toBe('->gateway->')
    expect(renameInRule(ws.model, 'u->api', 'api', 'gateway')).toBe('u->gateway')
    expect(renameInRule(ws.model, 'element.tag==shop', 'shop', 'store')).toBe('element.tag==shop')
    expect(ruleText('"a b"')).toBe('a b')
  })
})

describe('include expressions through parse and save', () => {
  it('reads an expression word of an include line as one token', () => {
    const tokens = lex('include element.tag==A,B ->api-> "element.tag==C D" web\n').tokens
    expect(tokens.map(t => [t.type, t.value])).toEqual([
      ['KEYWORD', 'include'], ['EXPRESSION', 'element.tag==A,B'], ['EXPRESSION', '->api->'],
      ['STRING', 'element.tag==C D'], ['IDENTIFIER', 'web'], ['NEWLINE', '\n'], ['EOF', ''],
    ])
    // Elsewhere the characters keep their usual meaning.
    expect(lex('a -> b "Uses"\n').tokens.map(t => t.type)).toEqual(['IDENTIFIER', 'ARROW', 'IDENTIFIER', 'STRING', 'NEWLINE', 'EOF'])
  })

  it('saves a hand-written smart view as written, not as the list it selects', () => {
    const ws = parsed()
    expect(containerView(ws).includeRules).toEqual(['element.tag==Database'])
    expect(shown(containerView(ws))).toEqual(['db'])
    const saved = serializeDSL(ws)
    expect(viewBody(saved)).toEqual(viewBody(DSL).map(l => l.replace('autolayout', 'autoLayout')))
    expect(serializeDSL(parsed(saved))).toBe(saved)
  })

  it('keeps each form, several rules, and rules mixed with explicit includes and excludes', () => {
    const lines = [
      'include element.type==Container',
      'include element.tag==Database',
      'include "element.type==Container && element.parent==shop"',
      'include ->api->',
      'include element.technology==Java',
      'include element.parent==shop',
      'include relationship.tag==Async',
      'exclude element.tag==External',
      'exclude relationship==*',
      'include u',
    ]
    const dsl = DSL.replace('            include element.tag==Database\n', lines.map(l => `            ${l}\n`).join(''))
    const ws = parsed(dsl)
    const v = containerView(ws)
    expect(v.includeRules).toHaveLength(7)
    expect(v.excludeRules).toEqual(['element.tag==External', 'relationship==*'])
    expect(v.includedElementIds).toEqual(['u'])
    // smtp is a container of Mail, which the exclude expression names by tag
    // only; the container itself has no External tag, so it stays.
    expect(shown(v)).toEqual(['api', 'db', 'smtp', 'u', 'web'])
    expect(v.elements.find(e => e.id === 'u')?.viaRule).toBeUndefined()
    expect(v.elements.find(e => e.id === 'db')?.viaRule).toBe(true)
    // Rules first, then the element's own include, so it shows on reload;
    // a relationship exclude after everything stays last, or the include
    // after it would bring u's relationships back.
    expect(viewBody(serializeDSL(ws))).toEqual([
      ...lines.filter(l => l !== 'include u' && l !== 'exclude relationship==*'),
      'include u', 'exclude relationship==*', 'autoLayout lr',
    ])
  })

  it('no longer drops an expression the lexer used to split with errors', () => {
    const dsl = DSL.replace('include element.tag==Database', 'include element.properties[tier]==data')
    expect(viewBody(serializeDSL(parsed(dsl)))).toEqual(['include element.properties[tier]==data', 'autoLayout lr'])
  })

  it('keeps animation steps naming elements a rule shows (TEA-411)', () => {
    const dsl = DSL.replace('            autolayout lr\n', '            animation {\n                db\n            }\n            autolayout lr\n')
    const ws = parsed(dsl)
    expect(ws.views.containerViews[0].animation).toEqual([['db']])
    // (viewBody stops at the animation block's closing brace.)
    expect(viewBody(serializeDSL(ws))).toEqual(['include element.tag==Database', 'animation {', 'db'])
  })

  it('reads the plural type names c4hero always accepted, and no inherited key as a type', () => {
    const ws = parsed()
    const view = ws.views.containerViews[0]
    expect(evaluateRule(ws.model, view, 'element.type==containers')).toEqual(evaluateRule(ws.model, view, 'element.type==Container'))
    expect(evaluateRule(ws.model, view, 'element.type==people')).toEqual(evaluateRule(ws.model, view, 'element.type==Person'))
    expect(evaluateRule(ws.model, view, 'element.type==constructor')).toBeNull()
  })

  it('reads owner and status properties, and an identifier that starts with "relationship"', () => {
    const { workspace: ws, errors } = parseDSL(`workspace {
    model {
        shop = softwareSystem "Shop" {
            relationshipApi = container "Rel API" {
                properties {
                    owner "Team A"
                    c4hero.status live
                }
            }
            db = container "DB"
        }
        relationshipApi -> db "Reads"
    }
    views {
        container shop "owned" {
            include "element.properties[owner]==Team A"
        }
        container shop "live" {
            include element.properties[c4hero.status]==live
        }
        container shop "out" {
            include relationshipApi->
        }
    }
}`)
    expect(errors).toEqual([])
    const shown = (key: string) => ws.views.containerViews.find(v => v.key === key)!.elements.map(e => e.id).sort()
    expect(shown('owned')).toEqual(['relationshipApi'])
    expect(shown('live')).toEqual(['relationshipApi'])
    expect(shown('out')).toEqual(['db', 'relationshipApi'])
  })

  it('renames a tag in a rule to a name with a dollar sign, as typed', () => {
    expect(renameTagInRule('element.tag==Zed', 'Zed', 'Data$&Store')).toBe('element.tag==Data$&Store')
    expect(renameTagInRule('element.tag==Zed,Core', 'Zed', "$'x")).toBe("element.tag==$'x,Core")
  })
})
