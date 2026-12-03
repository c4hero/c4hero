// A view's include rules (TEA-326). `include *` was the first one: the view
// keeps the rule instead of the list it expands to, so elements the model
// gains later still reach it. A Structurizr expression such as
// `include element.tag==Database` is the same idea with a different
// selection, so both go through here: the parser expands them, the store
// shows what they select after each edit, and the serializer writes the
// rules back as written instead of the list.
//
// Each rule is kept as written (quotes included), and only interpreted when
// asked, so one this file cannot evaluate still saves byte-identical. The
// forms and their results were checked against the Structurizr CLI's JSON
// export (structurizr-dsl 5.0.2): see viewRules.test.ts.

import type { Model, ModelElement, View } from '@/types/model'
import { hasViewRules, hierarchyGuard, modelImpliedRelationships, wildcardElements } from './wildcard'

/** Whether a word of an `include`/`exclude` line is an expression rather
 *  than an element identifier. Structurizr's own test (ExpressionParser
 *  .isExpression), on the word with any quotes removed. */
export function isExpression(word: string): boolean {
    const t = word.toLowerCase()
    return [
        'element==', 'element!=', 'element.type==', 'element.tag==', 'element.tag!=',
        'element.technology==', 'element.technology!=', 'element.parent==',
        'relationship.tag==', 'relationship.tag!=', 'relationship.source==',
        'relationship.destination==', 'relationship==',
    ].some((prefix) => t.startsWith(prefix))
        || /^element\.properties\[.*]==/.test(t)
        || /^relationship\.properties\[.*]==/.test(t)
        || t.includes('->')
}

/** The expression a rule holds, without the quotes it may be written in. */
export function ruleText(raw: string): string {
    return raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"') ? raw.slice(1, -1) : raw
}

export { hasViewRules }

const STATIC_VIEW_TYPES = new Set<View['type']>(['systemLandscape', 'systemContext', 'container', 'component'])

/** Whether c4hero evaluates rules in `view`: the static views. */
export function canHaveRules(view: View | undefined): view is View {
    return !!view && STATIC_VIEW_TYPES.has(view.type)
}

/** The element types Structurizr adds to each kind of static view; anything
 *  else an expression selects is skipped without an error. */
const PERMITTED: Record<string, ReadonlySet<ModelElement['type']>> = {
    systemLandscape: new Set(['person', 'softwareSystem']),
    systemContext: new Set(['person', 'softwareSystem']),
    container: new Set(['person', 'softwareSystem', 'container']),
    component: new Set(['person', 'softwareSystem', 'container', 'component']),
}

/** Every model element in declaration order, with its parent. */
interface Indexed {
    elements: ModelElement[]
    byId: Map<string, ModelElement>
    parentOf: Map<string, string>
}

// Not cached: the store evaluates rules on an Immer draft it is still
// changing, and the parser on a model it is still building.
function index(model: Model): Indexed {
    const elements: ModelElement[] = [...model.people]
    const parentOf = new Map<string, string>()
    for (const s of model.softwareSystems) {
        elements.push(s)
        for (const c of s.containers) {
            elements.push(c)
            parentOf.set(c.id, s.id)
            for (const comp of c.components) {
                elements.push(comp)
                parentOf.set(comp.id, c.id)
            }
        }
    }
    return { elements, byId: new Map(elements.map((e) => [e.id, e])), parentOf }
}

/** The element an identifier in an expression names: its id, the last
 *  segment of a hierarchical identifier (`shop.api`), or its name. */
export function resolveIdentifier(model: Model, ref: string): string | undefined {
    const { byId, elements } = index(model)
    if (byId.has(ref)) return ref
    const last = ref.includes('.') ? ref.slice(ref.lastIndexOf('.') + 1) : undefined
    if (last !== undefined && byId.has(last)) return last
    return elements.find((e) => e.name === ref)?.id
}

/** The element identifiers an expression names (`element.parent==x`,
 *  `->x->`), each with where it sits in the expression text, so a rename can
 *  rewrite them and a delete can tell the rule lost its subject. */
export function ruleIdentifiers(text: string): { ref: string; start: number }[] {
    const out: { ref: string; start: number }[] = []
    const visit = (expr: string, offset: number) => {
        const and = expr.indexOf(' &&')
        const or = expr.indexOf(' ||')
        const split = and >= 0 ? and : or
        if (split >= 0) {
            visit(expr.slice(0, split), offset)
            visit(expr.slice(split + 3), offset + split + 3)
            return
        }
        const lead = expr.length - expr.trimStart().length
        let body = expr.trim()
        let at = offset + lead
        if (body.toLowerCase().startsWith('element==')) { body = body.slice(9); at += 9 }
        if (body.toLowerCase().startsWith('element.parent==')) {
            out.push({ ref: body.slice(16), start: at + 16 })
            return
        }
        if (body.startsWith('->') || body.endsWith('->')) {
            const startTrim = body.startsWith('->') ? 2 : 0
            const inner = body.slice(startTrim, body.endsWith('->') ? body.length - 2 : body.length)
            if (isExpression(inner.trim())) visit(inner, at + startTrim)
            else if (inner.trim()) out.push({ ref: inner.trim(), start: at + startTrim + (inner.length - inner.trimStart().length) })
        }
    }
    visit(text, 0)
    return out
}

/** `raw` with every identifier that names `oldId` renamed to `newId`. A
 *  hierarchical identifier keeps its path, with the renamed segment swapped. */
export function renameInRule(model: Model, raw: string, oldId: string, newId: string): string {
    const quoted = raw !== ruleText(raw)
    let text = ruleText(raw)
    for (const { ref, start } of ruleIdentifiers(text).reverse()) {
        if (resolveIdentifier(model, ref) !== oldId && !ref.split('.').includes(oldId)) continue
        const renamed = ref.split('.').map((segment) => (segment === oldId ? newId : segment)).join('.')
        text = text.slice(0, start) + renamed + text.slice(start + ref.length)
    }
    return quoted ? `"${text}"` : text
}

const COUPLING_ORDER: ModelElement['type'][] = ['person', 'softwareSystem', 'container', 'component']

/** The elements related to `id` by a relationship, implied ones included,
 *  as Structurizr finds them for a static view: grouped by type in the
 *  order above. */
function couplings(model: Model, id: string, direction: 'in' | 'out'): string[] {
    const { byId } = index(model)
    const found = new Set<string>()
    const visit = (sourceId: string, destinationId: string) => {
        if (direction === 'out' && sourceId === id) found.add(destinationId)
        if (direction === 'in' && destinationId === id) found.add(sourceId)
    }
    for (const r of model.relationships) visit(r.sourceId, r.destinationId)
    for (const r of modelImpliedRelationships(model)) visit(r.sourceId, r.destinationId)
    const out: string[] = []
    for (const type of COUPLING_ORDER) {
        for (const other of found) if (byId.get(other)?.type === type) out.push(other)
    }
    return out
}

const TYPE_NAMES: Record<string, ModelElement['type'] | null> = {
    person: 'person',
    softwaresystem: 'softwareSystem',
    container: 'container',
    component: 'component',
    // Valid in Structurizr, but c4hero models no custom elements.
    custom: null,
}

/** The tags Structurizr reads for an element from the file c4hero writes:
 *  a person or software system keeps externality in `location`, which a
 *  save writes as the `External` tag (and Internal as no such tag). */
function tagsOf(element: ModelElement): readonly string[] {
    const location = 'location' in element ? element.location : undefined
    if (location === 'External' && !element.tags.includes('External')) return [...element.tags, 'External']
    if (location === 'Internal') return element.tags.filter((t) => t !== 'External')
    return element.tags
}

function hasAllTags(element: ModelElement, list: string): boolean {
    const tags = list.split(',').map((t) => t.trim()).filter(Boolean)
    const own = tagsOf(element)
    return tags.every((t) => own.includes(t))
}

const technologyOf = (e: ModelElement): string | undefined | null =>
    e.type === 'container' || e.type === 'component' ? e.technology : null

/** One expression without `&&`/`||`: the elements it selects from the whole
 *  model, or null when c4hero cannot evaluate it. */
function evaluateSimple(model: Model, expr: string): string[] | null {
    const { elements, byId, parentOf } = index(model)
    let e = expr.trim()
    const lower = e.toLowerCase()
    if (lower.startsWith('element==')) e = e.slice(9)
    if (e === '->') return null
    if (e.startsWith('->') || e.endsWith('->')) {
        const inner = e.slice(e.startsWith('->') ? 2 : 0, e.endsWith('->') ? e.length - 2 : e.length).trim()
        let subjects: string[] | null
        if (isExpression(inner)) subjects = evaluateSimple(model, inner)
        else {
            const id = resolveIdentifier(model, inner)
            subjects = id === undefined ? null : [id]
        }
        if (subjects === null) return null
        const out: string[] = []
        for (const id of subjects) {
            out.push(id)
            if (e.startsWith('->')) out.push(...couplings(model, id, 'in'))
            if (e.endsWith('->')) out.push(...couplings(model, id, 'out'))
        }
        return [...new Set(out)]
    }
    if (lower.startsWith('element.type==')) {
        const type = TYPE_NAMES[e.slice(14).trim().toLowerCase()]
        if (type === undefined) return null
        return type === null ? [] : elements.filter((x) => x.type === type).map((x) => x.id)
    }
    if (lower.startsWith('element.tag==')) return elements.filter((x) => hasAllTags(x, e.slice(13))).map((x) => x.id)
    if (lower.startsWith('element.tag!=')) return elements.filter((x) => !hasAllTags(x, e.slice(13))).map((x) => x.id)
    if (lower.startsWith('element.technology==')) {
        const value = e.slice(20)
        return elements.filter((x) => technologyOf(x) === value).map((x) => x.id)
    }
    if (lower.startsWith('element.technology!=')) {
        const value = e.slice(20)
        return elements.filter((x) => technologyOf(x) !== null && technologyOf(x) !== value).map((x) => x.id)
    }
    if (lower.startsWith('element.parent==')) {
        const parent = resolveIdentifier(model, e.slice(16).trim())
        if (parent === undefined || !byId.has(parent)) return null
        return elements.filter((x) => parentOf.get(x.id) === parent).map((x) => x.id)
    }
    const property = /^element\.properties\[(.*)]==(.*)$/i.exec(e)
    if (property) {
        const [, name, value] = property
        return elements.filter((x) => x.properties[name] === value).map((x) => x.id)
    }
    // `element!=`, relationship expressions and anything else.
    return null
}

/** What a rule selects from the whole model, before the view's own limits,
 *  or null when c4hero cannot evaluate it. Structurizr reads `a && b` and
 *  `a || b` as the first two operands only, `&&` before `||`. */
function evaluateText(model: Model, text: string): string[] | null {
    const combine = (parts: string[], keep: (a: string[], b: Set<string>) => string[]): string[] | null => {
        if (parts.length < 2) return null
        const a = evaluateSimple(model, parts[0])
        const b = evaluateSimple(model, parts[1])
        if (a === null || b === null) return null
        return keep(a, new Set(b))
    }
    if (text.includes(' &&')) return combine(text.split(' &&'), (a, b) => a.filter((id) => b.has(id)))
    if (text.includes(' ||')) {
        return combine(text.split(/ \|\|/), (a, b) => [...new Set([...a, ...b])])
    }
    return evaluateSimple(model, text)
}

/**
 * The elements one rule adds to `view`: what it selects that the view can
 * hold (a person or software system anywhere; a container in a container
 * or component view; a component in a component view), never the view's
 * own scope. Null when c4hero cannot evaluate the rule here (a
 * relationship expression, `element!=`, an unknown identifier, or any rule
 * of a dynamic or deployment view): it is kept and saved as written, and
 * the view shows only what its other lines add.
 */
export function evaluateRule(model: Model, view: View, raw: string): string[] | null {
    if (!STATIC_VIEW_TYPES.has(view.type)) return null
    const text = ruleText(raw)
    if (text.trim().toLowerCase() === 'element==*') return wildcardElements(model, view).map((e) => e.id)
    const selected = evaluateText(model, text)
    if (selected === null) return null
    const { byId } = index(model)
    const permitted = PERMITTED[view.type]
    const guard = hierarchyGuard(model, view)
    return selected.filter((id) => {
        const element = byId.get(id)
        return !!element && permitted.has(element.type) && !guard.isScope(id)
    })
}

/**
 * The elements `view`'s rules add, in the order a save writes them:
 * `include *` first, then each include expression, less what an exclude
 * expression removes. Shown elements outside it are there by an `include`
 * of their own; elements in it the view does not show are hidden on
 * purpose (View.excludedElementIds) or would sit next to their own parent
 * or child, which Structurizr never draws.
 */
export function ruleElements(model: Model, view: View): string[] {
    const ids: string[] = view.includeAll ? wildcardElements(model, view).map((e) => e.id) : []
    for (const raw of view.includeRules ?? []) ids.push(...evaluateRule(model, view, raw) ?? [])
    const excluded = new Set<string>()
    for (const raw of view.excludeRules ?? []) for (const id of evaluateRule(model, view, raw) ?? []) excluded.add(id)
    return [...new Set(ids)].filter((id) => !excluded.has(id))
}
