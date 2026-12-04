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
import { hasViewRules, hierarchyGuard, isRelationshipRule, modelImpliedRelationships, wildcardElements } from './wildcard'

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

/** `text` as one word of an `include`/`exclude` line: quoted when it has
 *  whitespace. */
function asWord(text: string): string {
    return /\s/.test(text) ? `"${text}"` : text
}

export { hasViewRules, isRelationshipRule }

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

/**
 * What evaluating rules needs from a model, built once per model state:
 * every element in declaration order with its parent, and (on first use)
 * who each element is related to, implied relationships included. Not kept
 * between calls: the store evaluates rules on an Immer draft it is still
 * changing, and the parser on a model it is still building. A caller that
 * evaluates many rules against one model state (every view after an edit)
 * builds one and passes it in.
 */
export interface RuleContext {
    model: Model
    elements: ModelElement[]
    byId: Map<string, ModelElement>
    parentOf: Map<string, string>
    related?: { in: Map<string, Set<string>>; out: Map<string, Set<string>> }
}

export function ruleContext(model: Model): RuleContext {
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
    return { model, elements, byId: new Map(elements.map((e) => [e.id, e])), parentOf }
}

/** The element an identifier in an expression names: its id, or its name. */
export function resolveIdentifier(model: Model | RuleContext, ref: string): string | undefined {
    const ctx = 'byId' in model ? model : ruleContext(model)
    if (ctx.byId.has(ref)) return ref
    return ctx.elements.find((e) => e.name === ref)?.id
}

/** The element identifiers an expression names (`element==x`,
 *  `element.parent==x`, `->x->`), each with where it sits in the expression
 *  text, so a rename can rewrite them and a delete can tell the rule lost
 *  its subject. */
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
        if (body.toLowerCase().startsWith('element==')) {
            body = body.slice(9)
            at += 9
            if (body && body !== '*' && !isExpression(body) && !body.startsWith('->') && !body.endsWith('->')) {
                out.push({ ref: body, start: at })
                return
            }
        }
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
    const lower = text.trimStart().toLowerCase()
    const lead = text.length - text.trimStart().length
    const endpoint = ['relationship.source==', 'relationship.destination=='].find((p) => lower.startsWith(p))
    if (endpoint) {
        // `relationship.source==api`: that element.
        const ref = text.slice(lead + endpoint.length).trim()
        if (ref && ref !== '*' && !/\s/.test(ref)) out.push({ ref, start: lead + endpoint.length })
    } else if (/^relationship(?:\.|[=!]=)/.test(lower)) {
        // `relationship.tag==x` and the like name no element.
    } else if (isRelationshipRule(text)) {
        // `source -> destination`: each end an identifier, `*` or an
        // element expression.
        const arrow = text.indexOf('->')
        const side = (part: string, offset: number) => {
            const body = part.trim()
            const at = offset + (part.length - part.trimStart().length)
            if (!body || body === '*') return
            if (isExpression(body)) visit(part, offset)
            else out.push({ ref: body, start: at })
        }
        side(text.slice(0, arrow), 0)
        side(text.slice(arrow + 2), arrow + 2)
    } else {
        visit(text, 0)
    }
    return out
}

/** `raw` with each identifier it names replaced by `rename(identifier)`,
 *  where that gives one; quoted when the result needs it. */
export function mapRuleIdentifiers(raw: string, rename: (ref: string) => string | undefined): string {
    const quoted = raw !== ruleText(raw)
    let text = ruleText(raw)
    let changed = false
    for (const { ref, start } of ruleIdentifiers(text).reverse()) {
        const renamed = rename(ref)
        if (renamed === undefined || renamed === ref) continue
        text = text.slice(0, start) + renamed + text.slice(start + ref.length)
        changed = true
    }
    if (!changed) return raw
    return quoted ? `"${text}"` : asWord(text)
}

/** `raw` with every identifier that names `oldId` renamed to `newId`. */
export function renameInRule(model: Model, raw: string, oldId: string, newId: string): string {
    // The model may hold the new id already: the old one is matched as
    // written, and a name through the model.
    const ctx = ruleContext(model)
    return mapRuleIdentifiers(raw, (ref) => (ref === oldId || resolveIdentifier(ctx, ref) === oldId ? newId : undefined))
}

/** `raw` with the tag `oldTag` renamed to `newTag` wherever it tests an
 *  element's or relationship's tags (`element.tag==a,b`, `relationship.tag!=a`). */
export function renameTagInRule(raw: string, oldTag: string, newTag: string): string {
    const quoted = raw !== ruleText(raw)
    const text = ruleText(raw).replace(
        /((?:element|relationship)\.tag(?:==|!=))(.*?)(?=\s&&|\s\|\||->|$)/gi,
        (_, head: string, list: string) => head + list.split(',').map((t) => (t.trim() === oldTag ? t.replace(oldTag, () => newTag) : t)).join(','),
    )
    if (text === ruleText(raw)) return raw
    return quoted ? `"${text}"` : asWord(text)
}

const COUPLING_ORDER: ModelElement['type'][] = ['person', 'softwareSystem', 'container', 'component']

/** The elements related to `id` by a relationship, implied ones included,
 *  as Structurizr finds them for a static view: grouped by type in the
 *  order above. */
function couplings(ctx: RuleContext, id: string, direction: 'in' | 'out'): string[] {
    if (!ctx.related) {
        const related = { in: new Map<string, Set<string>>(), out: new Map<string, Set<string>>() }
        const add = (map: Map<string, Set<string>>, from: string, to: string) => {
            let set = map.get(from)
            if (!set) map.set(from, (set = new Set()))
            set.add(to)
        }
        for (const r of [...ctx.model.relationships, ...modelImpliedRelationships(ctx.model)]) {
            add(related.out, r.sourceId, r.destinationId)
            add(related.in, r.destinationId, r.sourceId)
        }
        ctx.related = related
    }
    const found = ctx.related[direction].get(id) ?? new Set<string>()
    const out: string[] = []
    for (const type of COUPLING_ORDER) {
        for (const other of found) if (ctx.byId.get(other)?.type === type) out.push(other)
    }
    return out
}

const TYPE_NAMES = new Map<string, ModelElement['type'] | null>([
    ['person', 'person'],
    ['softwaresystem', 'softwareSystem'],
    ['container', 'container'],
    ['component', 'component'],
    // Not Structurizr's names, but c4hero has always read them.
    ['people', 'person'],
    ['softwaresystems', 'softwareSystem'],
    ['containers', 'container'],
    ['components', 'component'],
    // Valid in Structurizr, but c4hero models no custom elements.
    ['custom', null],
])

/** The tags Structurizr reads for an element from the file c4hero writes:
 *  a person or software system keeps externality in `location`, which a
 *  save writes as the `External` tag (and Internal as no such tag). */
function tagsOf(element: ModelElement): readonly string[] {
    const location = 'location' in element ? element.location : undefined
    if (location === 'External' && !element.tags.includes('External')) return [...element.tags, 'External']
    if (location === 'Internal') return element.tags.filter((t) => t !== 'External')
    return element.tags
}

const tagList = (list: string) => list.split(',').map((t) => t.trim()).filter(Boolean)

function hasAllTags(element: ModelElement, tags: string[]): boolean {
    const own = tagsOf(element)
    return tags.every((t) => own.includes(t))
}

/** An element's property as Structurizr reads it from the saved file: `owner`
 *  and `c4hero.status` are hoisted into fields on parse (and written back as
 *  properties on save), so they are not in `properties` here. */
function propertyOf(element: ModelElement, name: string): string | undefined {
    if (name === 'owner' && element.owner !== undefined) return element.owner
    if (name === 'c4hero.status' && element.status !== undefined) return element.status
    return element.properties[name]
}

const technologyOf = (e: ModelElement): string | undefined | null =>
    e.type === 'container' || e.type === 'component' ? e.technology : null

/** One expression without `&&`/`||`: the elements it selects from the whole
 *  model, or null when c4hero cannot evaluate it. */
function evaluateSimple(ctx: RuleContext, expr: string): string[] | null {
    const { elements, byId, parentOf } = ctx
    let e = expr.trim()
    const lower = e.toLowerCase()
    if (lower.startsWith('element==')) {
        e = e.slice(9).trim()
        // `element==api`: that one element.
        if (e && !isExpression(e) && !e.startsWith('->') && !e.endsWith('->')) {
            const id = resolveIdentifier(ctx, e)
            return id === undefined ? null : [id]
        }
    }
    if (e === '->') return null
    if (e.startsWith('->') || e.endsWith('->')) {
        const inner = e.slice(e.startsWith('->') ? 2 : 0, e.endsWith('->') ? e.length - 2 : e.length).trim()
        let subjects: string[] | null
        if (isExpression(inner)) subjects = evaluateSimple(ctx, inner)
        else {
            const id = resolveIdentifier(ctx, inner)
            subjects = id === undefined ? null : [id]
        }
        if (subjects === null) return null
        const out: string[] = []
        for (const id of subjects) {
            out.push(id)
            if (e.startsWith('->')) out.push(...couplings(ctx, id, 'in'))
            if (e.endsWith('->')) out.push(...couplings(ctx, id, 'out'))
        }
        return [...new Set(out)]
    }
    if (lower.startsWith('element.type==')) {
        const type = TYPE_NAMES.get(e.slice(14).trim().toLowerCase())
        if (type === undefined) return null
        return type === null ? [] : elements.filter((x) => x.type === type).map((x) => x.id)
    }
    if (lower.startsWith('element.tag==') || lower.startsWith('element.tag!=')) {
        const tags = tagList(e.slice(13))
        // An empty tag list: not something c4hero evaluates.
        if (tags.length === 0) return null
        const want = lower.startsWith('element.tag==')
        return elements.filter((x) => hasAllTags(x, tags) === want).map((x) => x.id)
    }
    if (lower.startsWith('element.technology==')) {
        const value = e.slice(20)
        return elements.filter((x) => technologyOf(x) === value).map((x) => x.id)
    }
    if (lower.startsWith('element.technology!=')) {
        const value = e.slice(20)
        return elements.filter((x) => technologyOf(x) !== null && technologyOf(x) !== value).map((x) => x.id)
    }
    if (lower.startsWith('element.parent==')) {
        const parent = resolveIdentifier(ctx, e.slice(16).trim())
        if (parent === undefined || !byId.has(parent)) return null
        return elements.filter((x) => parentOf.get(x.id) === parent).map((x) => x.id)
    }
    const property = /^element\.properties\[(.*)]==(.*)$/i.exec(e)
    if (property) {
        const [, name, value] = property
        return elements.filter((x) => propertyOf(x, name) === value).map((x) => x.id)
    }
    // `element!=`, relationship expressions and anything else.
    return null
}

/** What a rule selects from the whole model, before the view's own limits,
 *  or null when c4hero cannot evaluate it. Structurizr reads `a && b` and
 *  `a || b` as the first two operands only, `&&` before `||`. */
function evaluateText(ctx: RuleContext, text: string): string[] | null {
    if (isRelationshipRule(text)) return null
    const combine = (parts: string[], keep: (a: string[], b: Set<string>) => string[]): string[] | null => {
        if (parts.length < 2) return null
        const a = evaluateSimple(ctx, parts[0])
        const b = evaluateSimple(ctx, parts[1])
        if (a === null || b === null) return null
        return keep(a, new Set(b))
    }
    if (text.includes(' &&')) return combine(text.split(' &&'), (a, b) => a.filter((id) => b.has(id)))
    if (text.includes(' ||')) {
        return combine(text.split(/ \|\|/), (a, b) => [...new Set([...a, ...b])])
    }
    return evaluateSimple(ctx, text)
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
export function evaluateRule(model: Model, view: View, raw: string, ctx: RuleContext = ruleContext(model)): string[] | null {
    if (!STATIC_VIEW_TYPES.has(view.type)) return null
    const text = ruleText(raw)
    if (text.trim().toLowerCase() === 'element==*') return wildcardElements(model, view).map((e) => e.id)
    const selected = evaluateText(ctx, text)
    if (selected === null) return null
    const permitted = PERMITTED[view.type]
    const guard = hierarchyGuard(model, view)
    return selected.filter((id) => {
        const element = ctx.byId.get(id)
        return !!element && permitted.has(element.type) && !guard.isScope(id)
    })
}

/** Where `view`'s exclude rule `index` sits: how many include rules come
 *  before it (View.excludeRuleAt). */
export function excludeRulePosition(view: View, index: number): number {
    return Math.min(view.excludeRuleAt?.[index] ?? Infinity, view.includeRules?.length ?? 0)
}

/** One rule statement of a view: `include *`, an include expression or an
 *  exclude expression. `index` is its place in View.includeRules or
 *  View.excludeRules. */
export type RuleStatement =
    | { kind: 'all' }
    | { kind: 'include' | 'exclude'; raw: string; index: number }

/** `view`'s rule statements in the order they were written, which is the
 *  order they apply in and the order a save writes them. */
export function ruleStatements(view: View): RuleStatement[] {
    const includes = view.includeRules ?? []
    const excludes = view.excludeRules ?? []
    const out: RuleStatement[] = []
    for (let i = 0; i <= includes.length; i++) {
        excludes.forEach((raw, index) => {
            if (excludeRulePosition(view, index) === i) out.push({ kind: 'exclude', raw, index })
        })
        if (i < includes.length) out.push({ kind: 'include', raw: includes[i], index: i })
    }
    if (view.includeAll) out.splice(Math.min(view.includeAllAt ?? 0, out.length), 0, { kind: 'all' })
    return out
}

/**
 * The elements `view`'s rules add: each `include *` or include expression
 * adds what it selects, and an exclude expression removes what the rules
 * written before it added (statements apply in order). Shown elements
 * outside it are there by an `include` of their own; elements in it the
 * view does not show are hidden on purpose (View.excludedElementIds) or
 * would sit next to their own parent or child, which Structurizr never
 * draws.
 */
export function ruleElements(model: Model, view: View, ctx: RuleContext = ruleContext(model)): string[] {
    const ids = new Set<string>()
    for (const statement of ruleStatements(view)) {
        if (statement.kind === 'all') for (const e of wildcardElements(model, view)) ids.add(e.id)
        else if (statement.kind === 'include') for (const id of evaluateRule(model, view, statement.raw, ctx) ?? []) ids.add(id)
        else for (const id of evaluateRule(model, view, statement.raw, ctx) ?? []) ids.delete(id)
    }
    return [...ids]
}

/** Write `statements` back as `view`'s rules, each where it now sits. */
function setRuleStatements(view: View, statements: RuleStatement[]): void {
    const includes: string[] = []
    const excludes: string[] = []
    const positions: number[] = []
    let allAt: number | undefined
    statements.forEach((statement, at) => {
        if (statement.kind === 'all') allAt = at
        else if (statement.kind === 'include') includes.push(statement.raw)
        else { excludes.push(statement.raw); positions.push(includes.length) }
    })
    if (includes.length > 0) view.includeRules = includes
    else delete view.includeRules
    if (excludes.length > 0) view.excludeRules = excludes
    else delete view.excludeRules
    setExcludeRulePositions(view, positions)
    setIncludeAllPosition(view, allAt ?? 0)
}

/** Drop the rules of `view` that `drop` picks, keeping the remaining ones
 *  in the order they were written. `include *` is not one of them: pass
 *  `'all'` as `drop` to take that out. */
export function dropRules(view: View, drop: 'all' | ((raw: string, kind: 'include' | 'exclude') => boolean)): void {
    const statements = ruleStatements(view)
    if (drop === 'all') delete view.includeAll
    setRuleStatements(view, statements.filter((statement) => (
        statement.kind === 'all' ? drop !== 'all' : drop === 'all' || !drop(statement.raw, statement.kind)
    )))
}

/** Add include expression `raw` to `view`, after its other include rules.
 *  The exclude rules that applied to every include apply to it too, and
 *  `include *` stays where it was written. */
export function addIncludeRule(view: View, raw: string): void {
    const statements = ruleStatements(view)
    let at = statements.length
    // Exclude rules at the end with no recorded place follow every include.
    if (!view.excludeRuleAt) while (at > 0 && statements[at - 1].kind === 'exclude') at--
    statements.splice(at, 0, { kind: 'include', raw, index: view.includeRules?.length ?? 0 })
    setRuleStatements(view, statements)
}

/** Record where `include *` sits among the other rule statements, leaving
 *  the field out when it comes first or the view has no `include *`. */
export function setIncludeAllPosition(view: View, at: number): void {
    if (view.includeAll && at > 0) view.includeAllAt = at
    else delete view.includeAllAt
}

/** Record where each exclude rule sits, leaving the field out when every
 *  one follows every include rule. */
export function setExcludeRulePositions(view: View, positions: number[]): void {
    const last = view.includeRules?.length ?? 0
    if (positions.length > 0 && positions.some((at) => at < last)) view.excludeRuleAt = positions
    else delete view.excludeRuleAt
}
