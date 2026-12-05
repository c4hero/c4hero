// Structurizr DSL Serializer — converts a Workspace model back to clean,
// idiomatic Structurizr DSL text with proper formatting.

import type {
    Workspace,
    Person,
    SoftwareSystem,
    Container,
    Component,
    Relationship,
    View,
    AutoLayout,
    ElementStyle,
    RelationshipStyle,
    ViewConfiguration,
    Group,
    ModelElement,
    RelationshipInView,
    DeploymentEnvironment,
    DeploymentNode,
    InfrastructureNode,
    ContainerInstance,
    SoftwareSystemInstance,
    PropertyDeclaration,
    PropertyLayout,
    Perspective,
    WorkspaceDirective,
} from '@/types/model'
import { IDENTIFIER_PATTERN, dslIdentifierForm } from '@/lib/identifier'
import { normalizeElementStatus } from '@/lib/elementStatus'
import { deploymentNodeIds, isNodeOnlyStep } from '@/lib/deployment'
import { normalizeIncludePath } from './includeResolver'
import { representable, roundTripped } from './encoding'
import { enclosingSystems, exclusionMatches, hierarchyGuard } from './wildcard'
import { hasViewRules, isRelationshipRule, mapRuleIdentifiers, ruleElements, ruleStatements } from './viewRules'
import { shouldWriteViewKey } from './viewKey'

const INDENT = '    ' // 4 spaces
const GROUP_SEPARATOR = '/'
const GROUP_SEPARATOR_KEY = 'structurizr.groupSeparator'

/** The lines of an element's or relationship's `properties { }` block. */
interface PropertyBlock {
    lines: PropertyDeclaration[]
    directives: readonly { raw: string; sourcePath?: string }[]
}

interface ScopedGroup<T extends ModelElement> {
    group: Group
    globalMemberIds: Set<string>
    memberIds: Set<string>
    members: T[]
    children: ScopedGroup<T>[]
    order: number
}

interface GroupScope<T extends ModelElement> {
    ungrouped: T[]
    roots: ScopedGroup<T>[]
    nested: boolean
}

type ParallelStepNode =
    | { parallel: false; step: RelationshipInView }
    | { parallel: true; children: ParallelStepNode[] }

/** Raised when c4hero's richer boundary model cannot be represented by
 * Structurizr's single hierarchical group path per element. */
export class GroupSerializationError extends Error {
    constructor(message: string) {
        super(message)
        this.name = 'GroupSerializationError'
    }
}

// ─── Public API ─────────────────────────────────────────────────────

export interface SerializeOptions {
    /** Which file's content to emit (TEA-325 phase B):
     *  - `undefined` (default): everything, as one document.
     *  - `null`: the root file only — content that came from an `!include`d
     *    file is skipped (its `!include` line is still written).
     *  - a path: only content declared in that included file, as a bare
     *    model fragment (no `workspace`/`model` wrapper) ready to write back. */
    source?: string | null
}

export function serialize(workspace: Workspace, opts: SerializeOptions = {}): string {
    if (opts.source === undefined) return new SerializerContext(workspace).serialize()
    const filtered = filterBySource(workspace, opts.source)
    const ctx = new SerializerContext(filtered, workspace, opts.source)
    return opts.source === null ? ctx.serialize() : ctx.serializeFragment()
}

/** Shallow copy of `ws` keeping only content owned by `source` (`null` = root). */
function filterBySource(ws: Workspace, source: string | null): Workspace {
    const owned = (item: { sourcePath?: string }) => (source === null ? item.sourcePath === undefined : item.sourcePath === source)
    const model = ws.model
    const config = ws.views.configuration
    return {
        ...ws,
        // Preserved `!` lines belong to the root document only, and only
        // the ones written there — not ones read from an included file.
        directives: source === null ? ws.directives?.filter(owned) : undefined,
        model: {
            ...model,
            people: model.people.filter(owned),
            softwareSystems: model.softwareSystems.filter(owned).map((sys) => ({
                ...sys,
                containers: sys.containers.filter(owned).map((c) => ({ ...c, components: c.components.filter(owned) })),
            })),
            relationships: model.relationships.filter(owned),
            groups: model.groups.filter(owned),
            deploymentEnvironments: (model.deploymentEnvironments ?? []).filter(owned),
        },
        views: {
            ...ws.views,
            systemLandscapeViews: ws.views.systemLandscapeViews.filter(owned),
            systemContextViews: ws.views.systemContextViews.filter(owned),
            containerViews: ws.views.containerViews.filter(owned),
            componentViews: ws.views.componentViews.filter(owned),
            dynamicViews: (ws.views.dynamicViews ?? []).filter(owned),
            deploymentViews: (ws.views.deploymentViews ?? []).filter(owned),
            configuration: {
                ...config,
                styles: {
                    elements: config.styles.elements.filter(owned),
                    relationships: config.styles.relationships.filter(owned),
                },
                themes: source === null && config.themesSourcePath ? undefined : (source === null ? config.themes : undefined),
            },
        },
    }
}

/**
 * The workspace- or model-level property lines to write for `source`
 * (`undefined` = every file, `null` = the root). Each line recorded for that
 * file is kept in place; the line that supplies a key's effective value takes
 * its current value, so an edit lands where the key was written, while an
 * earlier line another file overrides is written back unchanged. A key no line
 * supplies (added since load) goes at the end of its owning file, as does an edit to
 * a key whose last line is in a `readOnly` file, since that file is never
 * written; a key no longer in `props` is removed with all its lines.
 */
function propertyLinesFor(
    props: Record<string, string> | undefined,
    declarations: PropertyDeclaration[] | undefined,
    source: string | null | undefined,
    readOnly: ReadonlySet<string> = new Set(),
    owner: string | null = null,
    equivalent: (key: string, original: string, value: string) => boolean = (_key, a, b) => a === b,
): PropertyDeclaration[] {
    if (!props) return []
    const last = new Map<string, PropertyDeclaration>()
    for (const d of declarations ?? []) last.set(d.key, d)
    // Include expansion may visit the same physical property line more than
    // once. Write that line only once, using its final occurrence so edits to
    // the effective value still reach the correct file. Distinct duplicate
    // lines in the original file must remain distinct.
    const sourceLocation = (d: PropertyDeclaration): string | undefined =>
        d.sourceLine !== undefined && d.sourceColumn !== undefined
            ? JSON.stringify([d.sourcePath ?? null, d.sourceLine, d.sourceColumn]) : undefined
    const finalOccurrence = new Map<string, PropertyDeclaration>()
    for (const d of declarations ?? []) {
        const location = sourceLocation(d)
        if (location !== undefined) finalOccurrence.set(location, d)
    }
    // Full serialization (JSON import) also preserves includes, so an edited
    // included value must follow them there as well as on save.
    const unwritable = (d: PropertyDeclaration) =>
        d.sourcePath !== undefined && (source === undefined || readOnly.has(d.sourcePath))
    const lines: PropertyDeclaration[] = []
    for (const d of declarations ?? []) {
        if (source !== undefined && (d.sourcePath ?? null) !== source) continue
        if (!Object.hasOwn(props, d.key)) continue
        const location = sourceLocation(d)
        if (source !== undefined && location !== undefined && finalOccurrence.get(location) !== d) continue
        const edited = last.get(d.key) === d && !unwritable(d) && !equivalent(d.key, d.value, props[d.key])
        lines.push(edited ? { ...d, value: props[d.key] } : d)
    }
    if (source === undefined || source === owner) {
        for (const [key, value] of Object.entries(props)) {
            const final = last.get(key)
            if (!final || (unwritable(final) && !equivalent(key, final.value, value))) {
                lines.push({ key, value, slot: Number.POSITIVE_INFINITY })
            }
        }
    }
    return lines
}

/** Every file some modelled content was read from, by its `sourcePath`. */
function contentFiles(ws: Workspace): string[] {
    const paths: (string | undefined)[] = []
    const add = (items: readonly { sourcePath?: string }[] | undefined) => { for (const item of items ?? []) paths.push(item.sourcePath) }
    const model = ws.model
    add(model.people)
    for (const sys of model.softwareSystems) {
        paths.push(sys.sourcePath)
        for (const c of sys.containers) { paths.push(c.sourcePath); add(c.components) }
    }
    add(model.relationships)
    add(model.groups)
    add(model.deploymentEnvironments)
    add(model.propertyDeclarations)
    add(ws.propertyDeclarations)
    add(ws.directives)
    const views = ws.views
    for (const list of [views.systemLandscapeViews, views.systemContextViews, views.containerViews, views.componentViews, views.dynamicViews, views.deploymentViews]) add(list)
    add(views.configuration.styles.elements)
    add(views.configuration.styles.relationships)
    if (views.configuration.themesSourcePath) paths.push(views.configuration.themesSourcePath)
    return paths.filter((p): p is string => p !== undefined)
}

/** The root-relative file an `!include` line reads, written in `from`
 *  (`null` = the root), or null for any other line or an unreadable target. */
function includeTarget(raw: string, from: string | null): string | null {
    const target = /^!include\s+(.+)$/i.exec(raw.trim())?.[1]
    if (target === undefined) return null
    const slash = from?.lastIndexOf('/') ?? -1
    return normalizeIncludePath(from !== null && slash !== -1 ? from.slice(0, slash) : '', target)
}

// ─── Serializer Context ─────────────────────────────────────────────

class SerializerContext {
    private workspace: Workspace
    private lines: string[] = []
    private depth = 0

    // Track which element IDs map to which variable-like names
    // IDs that look like valid identifiers are used as variable names
    private idToVar = new Map<string, string>()

    // Track all element IDs for relationship serialization
    private allElementIds = new Set<string>()
    /** Deployment nodes, infrastructure nodes and instances, from every file. */
    private deploymentIds = new Set<string>()
    /** Deployment node ids, worked out on the first deployment view with
     *  `animation` steps. */
    private deploymentNodeIdSet: Set<string> | undefined
    /** Every person, software system, container and component, from every
     *  file, mapped to the top-level person or software system it sits in,
     *  and to the ids of the elements it is nested in, innermost first. */
    private topLevelOf = new Map<string, Person | SoftwareSystem>()
    private ancestorsOf = new Map<string, string[]>()
    /** Relationships from every file. */
    private allRelationships: readonly Relationship[]
    /** Included files that declare a deployment environment. */
    private environmentFiles: ReadonlySet<string>
    // Set up by serializeModel() for writeRelationshipsBeforeEnvironment().
    private unwrittenTopLevel = new Set<string>()
    private writtenDirectives = new Set<WorkspaceDirective>()
    private relationshipsAbove = new Set<Relationship>()
    private topLevelGroups: GroupScope<Person | SoftwareSystem>
    private containerGroups = new Map<string, GroupScope<Container>>()
    private componentGroups = new Map<string, GroupScope<Component>>()
    private hasNestedGroups = false
    /** The model's own `structurizr.groupSeparator`, else ours. */
    private groupSeparator: string
    private workspacePropertyLines: PropertyDeclaration[]
    private modelPropertyLines: PropertyDeclaration[]
    /** See SerializeOptions.source. */
    private source: string | null | undefined
    /** Included files a save never writes. */
    private readOnly: ReadonlySet<string>
    private included: ReadonlySet<string>
    /** Full serialization only: preserved `!include` lines of loaded files.
     *  Their content is written inline, so the line itself is not, or a reload
     *  would declare that content twice (TEA-352). */
    private inlinedIncludes = new Set<WorkspaceDirective>()
    /** Full serialization only: the files whose content it writes inline,
     *  known from `includedFiles` or, without it, from `sourcePath`. */
    private inlinedFiles: ReadonlySet<string> = new Set()
    /** The unfiltered model: `include *` expands against all of it, whichever
     *  file each element was declared in. */
    private wildcardModel: Workspace['model']

    /** `idSource` supplies the identifier maps when `workspace` is a filtered
     *  view of a larger model, so cross-file references still resolve. */
    constructor(workspace: Workspace, idSource: Workspace = workspace, source?: string | null) {
        this.workspace = workspace
        this.source = source
        this.wildcardModel = idSource.model
        this.included = new Set((idSource.includedFiles ?? []).map(f => f.path))
        this.readOnly = new Set((idSource.includedFiles ?? []).filter((f) => !f.writable).map((f) => f.path))
        if (source === undefined) {
            this.inlinedFiles = new Set([...this.included, ...contentFiles(idSource)])
            for (const d of workspace.directives ?? []) if (this.inlinesInclude(d.raw, d.sourcePath ?? null)) this.inlinedIncludes.add(d)
        }
        this.allRelationships = idSource.model.relationships
        this.environmentFiles = new Set((idSource.model.deploymentEnvironments ?? []).flatMap(env => env.sourcePath ?? []))
        // Ownership of a property line depends on every file's lines, so this
        // reads the unfiltered workspace.
        this.workspacePropertyLines = propertyLinesFor(idSource.properties, idSource.propertyDeclarations, source, this.readOnly)
        this.modelPropertyLines = propertyLinesFor(idSource.model.properties, idSource.model.propertyDeclarations, source, this.readOnly)
        this.buildIdMaps(idSource)
        this.topLevelGroups = this.buildGroupScope(
            [...workspace.model.people, ...workspace.model.softwareSystems],
            true,
        )
        this.hasNestedGroups ||= this.topLevelGroups.nested
        for (const sys of workspace.model.softwareSystems) {
            const containers = this.buildGroupScope(sys.containers)
            this.containerGroups.set(sys.id, containers)
            this.hasNestedGroups ||= containers.nested
            for (const container of sys.containers) {
                const components = this.buildGroupScope(container.components)
                this.componentGroups.set(container.id, components)
                this.hasNestedGroups ||= components.nested
            }
        }
        const configured = idSource.model.properties?.[GROUP_SEPARATOR_KEY]
        this.groupSeparator = configured ?? GROUP_SEPARATOR
        if (this.hasNestedGroups) {
            // Only nested groups write the separator, so only they need it intact.
            if (configured !== undefined && (configured.length === 0 || roundTripped(configured) !== configured)) {
                throw new GroupSerializationError('Cannot export the configured group separator unchanged. Choose a non-empty separator that can be represented in DSL.')
            }
            const badName = workspace.model.groups.find(group => group.name.includes(this.groupSeparator))
            if (badName) {
                throw new GroupSerializationError(
                    `Cannot export nested group "${badName.name}": group names may not contain `
                    + `the configured separator "${this.groupSeparator}". Rename the group first.`,
                )
            }
        }
    }

    /**
     * Project flat c4hero group membership into the one group path Structurizr
     * permits at a single abstraction scope. Disjoint sets are siblings and a
     * proper subset is a nested group. Explicit parentId retains nesting when
     * parent and child aggregate to equal sets; unrelated crossing or equal
     * sets would require two paths, so fail instead of silently degrading the
     * exported model.
     */
    private buildGroupScope<T extends ModelElement>(
        elements: T[],
        includeGloballyEmpty = false,
    ): GroupScope<T> {
        const elementIds = new Set(elements.map(element => element.id))
        const groups: ScopedGroup<T>[] = this.workspace.model.groups
            .map((group, order) => ({
                group,
                globalMemberIds: new Set(group.elementIds),
                memberIds: new Set(group.elementIds.filter(id => elementIds.has(id))),
                members: [],
                children: [],
                order,
            }))
            .filter(scoped => scoped.memberIds.size > 0 || (includeGloballyEmpty && scoped.group.elementIds.length === 0))

        const allGroupsById = new Map(this.workspace.model.groups.map(group => [group.id, group]))
        const scopedById = new Map(groups.map(group => [group.group.id, group]))
        for (const scoped of groups) {
            const seen = new Set([scoped.group.id])
            let parentId = scoped.group.parentId
            while (parentId) {
                if (seen.has(parentId)) {
                    throw new GroupSerializationError(
                        `Cannot export group "${scoped.group.name}": its parent hierarchy contains a cycle.`,
                    )
                }
                seen.add(parentId)
                const parent = allGroupsById.get(parentId)
                if (!parent) {
                    throw new GroupSerializationError(
                        `Cannot export group "${scoped.group.name}": parent group ${parentId} does not exist.`,
                    )
                }
                parentId = parent.parentId
            }
        }
        const isExplicitDescendant = (child: Group, ancestor: Group): boolean => {
            const seen = new Set<string>()
            let parentId = child.parentId
            while (parentId) {
                if (parentId === ancestor.id) return true
                if (seen.has(parentId)) {
                    throw new GroupSerializationError(
                        `Cannot export group "${child.name}": its parent hierarchy contains a cycle.`,
                    )
                }
                seen.add(parentId)
                const parent = allGroupsById.get(parentId)
                if (!parent) {
                    throw new GroupSerializationError(
                        `Cannot export group "${child.name}": parent group ${parentId} does not exist.`,
                    )
                }
                parentId = parent.parentId
            }
            return false
        }

        for (const child of groups) {
            if (!child.group.parentId) continue
            const explicitParent = allGroupsById.get(child.group.parentId)
            if (!explicitParent) {
                throw new GroupSerializationError(
                    `Cannot export group "${child.group.name}": parent group ${child.group.parentId} does not exist.`,
                )
            }
            const parentIds = new Set(explicitParent.elementIds)
            if (![...child.globalMemberIds].every(id => parentIds.has(id))) {
                throw new GroupSerializationError(
                    `Cannot export nested group "${child.group.name}": its parent "${explicitParent.name}" `
                    + 'does not contain all of its members.',
                )
            }
        }

        for (let i = 0; i < groups.length; i++) {
            for (let j = i + 1; j < groups.length; j++) {
                const a = groups[i]
                const b = groups[j]
                const intersection = [...a.memberIds].filter(id => b.memberIds.has(id))
                if (intersection.length === 0) continue

                if (isExplicitDescendant(a.group, b.group) || isExplicitDescendant(b.group, a.group)) continue

                const aInsideB = a.globalMemberIds.size < b.globalMemberIds.size
                    && [...a.globalMemberIds].every(id => b.globalMemberIds.has(id))
                const bInsideA = b.globalMemberIds.size < a.globalMemberIds.size
                    && [...b.globalMemberIds].every(id => a.globalMemberIds.has(id))
                if (aInsideB || bInsideA) continue

                const names = intersection.map(id => this.elementName(id)).join(', ')
                throw new GroupSerializationError(
                    `Cannot export groups "${a.group.name}" and "${b.group.name}": `
                    + `${names} ${intersection.length === 1 ? 'belongs' : 'belong'} to both groups, `
                    + 'but neither group is nested inside the other. Make the groups disjoint or one a strict subset of the other.',
                )
            }
        }

        const parent = new Map<ScopedGroup<T>, ScopedGroup<T>>()
        for (const child of groups) {
            if (child.group.parentId) {
                const explicitParent = scopedById.get(child.group.parentId)
                if (explicitParent) {
                    parent.set(child, explicitParent)
                    continue
                }
            }
            const candidates = groups
                .filter(candidate => candidate !== child
                    && child.globalMemberIds.size < candidate.globalMemberIds.size
                    && [...child.globalMemberIds].every(id => candidate.globalMemberIds.has(id)))
                .sort((a, b) => a.globalMemberIds.size - b.globalMemberIds.size || a.order - b.order)
            if (candidates[0]) parent.set(child, candidates[0])
        }

        for (const group of groups) {
            const p = parent.get(group)
            if (p) p.children.push(group)
        }
        for (const group of groups) group.children.sort((a, b) => a.order - b.order)

        for (const element of elements) {
            const memberships = groups
                .filter(group => group.memberIds.has(element.id))
                .sort((a, b) => {
                    if (isExplicitDescendant(a.group, b.group)) return -1
                    if (isExplicitDescendant(b.group, a.group)) return 1
                    return a.globalMemberIds.size - b.globalMemberIds.size || a.order - b.order
                })
            if (memberships[0]) memberships[0].members.push(element)
        }

        const ungrouped = elements.filter(element => !groups.some(group => group.memberIds.has(element.id)))
        const roots = groups.filter(group => !parent.has(group)).sort((a, b) => a.order - b.order)
        const nested = parent.size > 0

        return { ungrouped, roots, nested }
    }

    /** Full serialization writes every loaded file's content inline, so it
     *  drops the `!include` line that read it. Includes inside a `properties`
     *  block are kept: their lines are not written inline (see propertyBlock). */
    private inlinesInclude(raw: string, from: string | null): boolean {
        if (this.source !== undefined) return false
        const target = includeTarget(raw, from)
        return target !== null && this.inlinedFiles.has(target)
    }

    /** Full serialization writes everything into the root, so a kept
     *  `!include` read from a file in a folder is rewritten relative to the
     *  root, or it would no longer find its file. */
    private rootRelative(raw: string, from: string | null | undefined): string {
        if (this.source !== undefined || !from?.includes('/')) return raw
        const target = includeTarget(raw, from)
        if (target === null) return raw
        return `!include ${/\s/.test(target) ? `"${target}"` : target}`
    }

    /** The `!` lines to write in an element's own block. */
    private elementDirectives(el: { directives?: string[]; sourcePath?: string }): string[] {
        return (el.directives ?? [])
            .filter((d) => !this.inlinesInclude(d, el.sourcePath ?? null))
            .map((d) => this.rootRelative(d, el.sourcePath))
    }

    private elementName(id: string): string {
        for (const person of this.workspace.model.people) {
            if (person.id === id) return `"${person.name}"`
        }
        for (const sys of this.workspace.model.softwareSystems) {
            if (sys.id === id) return `"${sys.name}"`
            for (const container of sys.containers) {
                if (container.id === id) return `"${container.name}"`
                const component = container.components.find(item => item.id === id)
                if (component) return `"${component.name}"`
            }
        }
        return `element ${id}`
    }

    private buildIdMaps(idSource: Workspace): void {
        const model = idSource.model

        for (const person of model.people) {
            this.registerElement(person.id)
            this.topLevelOf.set(person.id, person)
        }

        for (const sys of model.softwareSystems) {
            this.registerElement(sys.id)
            this.topLevelOf.set(sys.id, sys)
            for (const container of sys.containers) {
                this.registerElement(container.id)
                this.topLevelOf.set(container.id, sys)
                this.ancestorsOf.set(container.id, [sys.id])
                for (const comp of container.components) {
                    this.registerElement(comp.id)
                    this.topLevelOf.set(comp.id, sys)
                    this.ancestorsOf.set(comp.id, [container.id, sys.id])
                }
            }
        }

        // Tolerate workspaces persisted before deployment support existed.
        for (const env of model.deploymentEnvironments ?? []) {
            this.registerDeploymentNodes(env.deploymentNodes)
        }
    }

    private registerDeploymentNodes(nodes: DeploymentNode[]): void {
        for (const node of nodes) {
            this.registerDeploymentElement(node.id)
            for (const infra of node.infrastructureNodes) this.registerDeploymentElement(infra.id)
            for (const inst of node.containerInstances) this.registerDeploymentElement(inst.id)
            for (const inst of node.softwareSystemInstances) this.registerDeploymentElement(inst.id)
            this.registerDeploymentNodes(node.children)
        }
    }

    private registerDeploymentElement(id: string): void {
        this.registerElement(id)
        this.deploymentIds.add(id)
    }

    private usedVarNames = new Set<string>()

    private registerElement(id: string): void {
        this.allElementIds.add(id)
        // Use the element's own ID as the DSL variable name so that IDs
        // survive a serialize → parse roundtrip (critical for sidecar data).
        // Sanitize to make it a valid identifier: hyphens and other invalid
        // chars become underscores, a leading digit gets an 'e'. Shared with
        // the OKF export, which has to name the same post-roundtrip form.
        const sanitized = dslIdentifierForm(id)
        // Ensure uniqueness (rare: two distinct IDs with the same sanitized form)
        let varName = sanitized || 'element'
        if (this.usedVarNames.has(varName)) {
            let i = 2
            while (this.usedVarNames.has(`${sanitized}_${i}`)) i++
            varName = `${sanitized}_${i}`
        }
        this.idToVar.set(id, varName)
        this.usedVarNames.add(varName)
    }

    private indent(): string {
        return INDENT.repeat(this.depth)
    }

    private emit(line: string): void {
        if (line === '') {
            this.lines.push('')
        } else {
            this.lines.push(this.indent() + line)
        }
    }

    private emitBlank(): void {
        // Only emit blank if last line isn't already blank
        if (this.lines.length > 0 && this.lines[this.lines.length - 1] !== '') {
            this.lines.push('')
        }
    }

    /**
     * Tags to emit for an element that has a `location`.
     *
     * Structurizr removed the `location` keyword; externality is now carried
     * by the `External` tag. c4hero keeps the field (it drives the UI and the
     * model), and the parser maps the tag back on import.
     */
    private locationAwareTags(
        el: { tags: string[]; location?: string; propertyLayout?: PropertyLayout },
        defaults: string[],
    ): string | undefined {
        let tags = el.tags
        // When a `c4hero.location` line carries it (see elementProperties),
        // a tag would copy an included value into the declaration (TEA-351).
        if (el.location === 'External' && !tags.includes('External') && !this.locationIsProperty(el)) {
            tags = [...tags, 'External']
        } else if (el.location !== undefined && el.location !== 'External' && tags.includes('External')) {
            // Contradictory combination (an explicit non-External location —
            // Internal or Unspecified — plus an External user tag): emitting
            // the tag would flip the element to External on the next parse.
            // The explicit field wins; the tag is dropped.
            tags = tags.filter(t => t !== 'External')
        }
        return this.getExtraTags(tags, defaults)
    }

    /** Native tags normally carry location. When an include can supply the
     *  legacy `c4hero.location` property, it is written as one instead, so an
     *  override follows the include. */
    private locationIsProperty(el: { propertyLayout?: PropertyLayout }): boolean {
        return el.propertyLayout?.declarations.some(d => d.key === 'c4hero.location') ?? false
    }

    /**
     * Properties to emit for an element. `owner` and `status` are not
     * Structurizr keywords (the real parser rejects them inside an element
     * block), so they travel inside the `properties` block — `owner` under the
     * bare `owner` key, `status` under `c4hero.status`; the parser hoists both
     * back to their fields. Derived keys are emitted first and deliberately
     * win over a colliding user property (the collision is only reachable by
     * hand-writing a reserved key next to the legacy bare keyword), so
     * serialize → parse → serialize is byte-identical.
     */
    private elementProperties(
        el: { owner?: string; status?: string; location?: string; propertyLayout?: PropertyLayout; properties: Record<string, string> },
    ): Record<string, string> {
        return this.mergeDerivedProperties(
            [
                ['owner', el.owner],
                ['c4hero.status', el.status],
                ['c4hero.location', this.locationIsProperty(el) ? el.location : undefined],
            ],
            el.properties,
        )
    }

    /**
     * Properties to emit for a relationship. `status`, `lineStyle`, and
     * `interactionStyle` are not Structurizr keywords in a relationship body
     * (the real parser rejects them), so they travel as `c4hero.status` /
     * `c4hero.lineStyle` / `c4hero.interactionStyle` properties, with the same
     * derived-first, derived-wins rules as elementProperties().
     */
    private relationshipProperties(rel: Relationship): Record<string, string> {
        return this.mergeDerivedProperties(
            [
                ['c4hero.status', rel.status],
                ['c4hero.lineStyle', rel.lineStyle],
                ['c4hero.interactionStyle', rel.interactionStyle],
            ],
            rel.properties,
        )
    }

    /**
     * Merge derived (field-encoded) keys ahead of user properties. A reserved
     * key always occupies its leading slot — filled from the field when set
     * (deliberately winning over a colliding user property), else from a user
     * property with that key. The fixed position matters: parsing hoists a
     * valid reserved-key property onto its field and forgets where it sat in
     * the block, so only a position-independent emission order keeps
     * serialize → parse → serialize byte-identical. Null prototype so
     * `key in props` cannot match inherited names like `constructor`.
     */
    private mergeDerivedProperties(
        derived: ReadonlyArray<readonly [string, string | undefined]>,
        user: Record<string, string>,
    ): Record<string, string> {
        const props: Record<string, string> = Object.create(null)
        for (const [key, fieldVal] of derived) {
            if (fieldVal) {
                props[key] = fieldVal
            } else if (Object.prototype.hasOwnProperty.call(user, key)) {
                props[key] = user[key]
            }
        }
        for (const [key, val] of Object.entries(user)) {
            if (!(key in props)) props[key] = val
        }
        return this.emittableProperties(props)
    }

    /** Drop entries whose key or value encodes to nothing: Structurizr rejects
     *  `"key" ""` and a nameless property, so they are unrepresentable. Applied
     *  before any `hasProperties` check so an element with only such entries
     *  gets no empty block. Found by the generated conformance corpus (TEA-63). */
    private emittableProperties(props: Record<string, string>): Record<string, string> {
        const out: Record<string, string> = Object.create(null)
        for (const [key, val] of Object.entries(props)) {
            if (this.escapeString(key).length > 0 && this.escapeString(val).length > 0) out[key] = val
        }
        return out
    }

    /** Emit a `properties { }` block for any user-defined key/value pairs. */
    private serializeProperties(props: Record<string, string>): void {
        this.emitPropertyLines(Object.entries(props).map(([key, value]) => ({ key, value, slot: 0 })), [], [])
    }

    /** The lines of an element's or relationship's `properties { }` block, or
     *  null when it writes none. With a PropertyLayout, only the lines and `!`
     *  lines of the file being written, each in its recorded position; see
     *  PropertyLayout. */
    private propertyBlock(
        props: Record<string, string>, layout: PropertyLayout | undefined, owner: string | null,
        hoistsStatus = false, location?: string,
    ): PropertyBlock | null {
        if (!layout) {
            const lines = Object.entries(props).map(([key, value]) => ({ key, value, slot: 0 }))
            return lines.length > 0 ? { lines, directives: [] } : null
        }
        // Full serialization keeps only this holder's own include directives.
        // Included property text must not be emitted again with file-local slots.
        const source = this.source === undefined ? owner : this.source
        const equivalent = (key: string, original: string, value: string) =>
            original === value || (hoistsStatus && key === 'c4hero.status' && normalizeElementStatus(original) === value)
        // Full serialization writes the owner's own lines inline, so every
        // file it reaches through `!include` is left unwritten, whether or not
        // `includedFiles` lists it (TEA-351).
        const unwritten = this.source === undefined
            ? new Set([...this.included, ...layout.declarations.flatMap((d) => d.sourcePath ?? [])].filter((path) => path !== owner))
            : this.readOnly
        layout = this.inlineDeletedIncludes(layout, props, source)
        let lines = propertyLinesFor(props, layout.declarations, source, unwritten, owner, equivalent)
        const directives = layout.directives.filter((d) => (d.sourcePath ?? null) === source)
        // Once no `!` line is left (each was replaced by its values), the
        // parser reads Unspecified back as a plain property, so it is not
        // written, as in a block that never had an include.
        if (location === 'Unspecified' && directives.length === 0) lines = lines.filter((l) => l.key !== 'c4hero.location')
        return lines.length > 0 || directives.length > 0 ? { lines, directives } : null
    }

    /**
     * A key set by a line in another file (an include) that is no longer in
     * `props` was deleted, or its field cleared, since load. While the
     * `!include` stays, a reload brings the value back, and the included file
     * is never written. So the include in `source` that reaches that file is
     * replaced by the lines it supplied, written in its place into `source`;
     * the deleted key is then left out like any other (TEA-351).
     */
    private inlineDeletedIncludes(layout: PropertyLayout, props: Record<string, string>, source: string | null): PropertyLayout {
        const fileOf = (item: { sourcePath?: string }) => item.sourcePath ?? null
        const deleted = layout.declarations.filter((d) => d.sourcePath !== undefined && d.sourcePath !== source
            && !Object.hasOwn(props, d.key)
            // A line that cannot be written was never a value to delete.
            && this.escapeString(d.key).length > 0 && this.escapeString(d.value).length > 0)
        if (deleted.length === 0) return layout
        const includer = new Map<string, string | null>()
        for (const d of layout.directives) {
            const target = includeTarget(d.raw, fileOf(d))
            if (target !== null && !includer.has(target)) includer.set(target, fileOf(d))
        }
        /** The file `source` itself includes that leads to `path`. */
        const reachedThrough = (path: string): string | undefined => {
            const seen = new Set<string>()
            let current = path
            while (!seen.has(current)) {
                seen.add(current)
                const parent = includer.get(current)
                if (parent === source) return current
                if (parent === undefined || parent === null) return undefined
                current = parent
            }
            return undefined
        }
        const inlined = new Set(deleted.flatMap((d) => reachedThrough(d.sourcePath!) ?? []))
        const own = layout.directives.filter((d) => fileOf(d) === source)
        const ownTargets = own.map((d) => includeTarget(d.raw, source))
        const removed = ownTargets.map((t) => t !== null && inlined.has(t))
        if (!removed.includes(true)) return layout
        const removedBefore = (slot: number) => removed.slice(0, slot).filter(Boolean).length
        const declarations = layout.declarations.map((d): PropertyDeclaration => {
            if (fileOf(d) === source) return { ...d, slot: d.slot - removedBefore(d.slot) }
            const through = d.sourcePath === undefined ? undefined : reachedThrough(d.sourcePath)
            const index = through === undefined ? -1 : ownTargets.findIndex((t, i) => removed[i] && t === through)
            if (index === -1) return d
            // Now a line of `source`, written where its include was.
            return { key: d.key, value: d.value, slot: index - removedBefore(index), ...(source === null ? {} : { sourcePath: source }) }
        })
        return { declarations, directives: layout.directives.filter((d) => !removed[own.indexOf(d)]) }
    }

    /** Write a block from propertyBlock(). */
    private serializePropertyBlock(block: PropertyBlock): void {
        this.emitPropertyLines(block.lines, [], block.directives)
    }

    // ─── Main Serialize ─────────────────────────────────────────────

    /** Emit the model block's *contents* only, at column 0 — the shape of a
     *  file that is `!include`d from inside `model { }`. */
    serializeFragment(): string {
        this.serializeModel()
        // Drop `model {` / `}` and one level of indent.
        const body = this.lines.slice(1, -1).map((l) => (l.startsWith('    ') ? l.slice(4) : l))
        while (body.length > 0 && body[body.length - 1] === '') body.pop()
        while (body.length > 0 && body[0] === '') body.shift()
        return body.join('\n') + (body.length > 0 ? '\n' : '')
    }

    serialize(): string {
        const ws = this.workspace
        const parts: string[] = []

        parts.push('workspace')
        if (ws.name) parts.push(`"${this.escapeString(ws.name)}"`)
        if (ws.description) parts.push(`"${this.escapeString(ws.description)}"`)

        this.emit(parts.join(' ') + ' {')
        this.depth++

        if (this.emitPropertyLines(this.workspacePropertyLines, ['workspace', 'workspaceProperties'])) this.emitBlank()

        this.emitBlank()
        this.serializeModel()
        this.emitBlank()
        this.serializeViews()

        if (ws.scope && ws.scope !== 'none') {
            this.emitBlank()
            this.emit('configuration {')
            this.depth++
            this.emit(`scope ${ws.scope}`)
            this.depth--
            this.emit('}')
        }

        this.emitBlank()

        this.depth--
        this.emit('}')

        // Clean up trailing blank lines
        while (this.lines.length > 0 && this.lines[this.lines.length - 1] === '') {
            this.lines.pop()
        }
        this.lines.push('') // final newline

        return this.lines.join('\n')
    }

    // ─── Model ──────────────────────────────────────────────────────

    /**
     * Write workspace- or model-level property lines interleaved with that
     * block kind's preserved directives, each line at its recorded `slot`, so
     * an `!include` that sets a property keeps its place relative to the
     * lines it overrides or is overridden by. Directives of the `…Properties`
     * scope go inside a `properties { }` block, the rest outside it; adjacent
     * lines share one block. Returns true if anything was written.
     */
    private emitPropertyLines(
        lines: PropertyDeclaration[], scopes: WorkspaceDirective['scope'][],
        directives: readonly { raw: string; scope?: WorkspaceDirective['scope']; sourcePath?: string }[]
            = (this.workspace.directives ?? []).filter((d) => scopes.includes(d.scope)),
    ): boolean {
        let open = false
        let any = false
        const setOpen = (want: boolean) => {
            if (want === open) return
            if (want) { this.emit('properties {'); this.depth++ } else { this.depth--; this.emit('}') }
            open = want
        }
        for (let i = 0; i <= directives.length; i++) {
            for (const line of lines) {
                if (Math.min(line.slot, directives.length) !== i) continue
                // Structurizr rejects `"key" ""` ("A property value must be
                // specified") and a nameless property, so entries that encode
                // to nothing are unrepresentable and skipped — the same rule as
                // trailing backslashes. Found by the generated conformance
                // corpus (TEA-63).
                const key = this.escapeString(line.key)
                const value = this.escapeString(line.value)
                if (key.length === 0 || value.length === 0) continue
                setOpen(true)
                this.emit(`"${key}" "${value}"`)
                any = true
            }
            const directive = directives[i]
            if (!directive) break
            // Still counted, so every line keeps its slot.
            if (this.inlinedIncludes.has(directive as WorkspaceDirective)) continue
            // No scope: a line of an element's or relationship's properties block.
            setOpen(directive.scope === undefined || directive.scope.endsWith('Properties'))
            this.emit(this.rootRelative(directive.raw, directive.sourcePath))
            any = true
        }
        setOpen(false)
        return any
    }

    /** Re-emit preserved `!` lines for one block, verbatim and in original
     *  order. Model-scope lines that were written after a declaration (or
     *  inside a group) are held back for `emitDirectivesAfter` /
     *  `emitGroupDirectives` so their single-pass ordering survives; the rest
     *  go ahead of any generated content. Returns true if any were written. */
    private emitDirectives(scope: 'model' | 'views'): boolean {
        let any = false
        for (const d of this.workspace.directives ?? []) {
            if (d.scope !== scope && !(scope === 'model' && d.scope === 'modelProperties')) continue
            if (scope === 'model' && (d.after || d.groupId)) continue
            if (scope === 'model') any = this.emitModelDirective(d) || any
            else if (!this.inlinedIncludes.has(d)) { this.emit(this.rootRelative(d.raw, d.sourcePath)); any = true }
        }
        return any
    }

    /** Model-scope directives anchored right after `id` (an element,
     *  environment or group that has just been emitted). */
    private emitDirectivesAfter(id: string): void {
        for (const d of this.workspace.directives ?? []) {
            if ((d.scope === 'model' || d.scope === 'modelProperties') && d.after === id) this.emitModelDirective(d)
        }
    }

    /** Directives written at the top of a group block. */
    private emitGroupDirectives(groupId: string): boolean {
        let any = false
        for (const d of this.workspace.directives ?? []) {
            if ((d.scope === 'model' || d.scope === 'modelProperties') && d.groupId === groupId && !d.after) any = this.emitModelDirective(d) || any
        }
        return any
    }

    /** Model includes can be anchored after an element/group. Emit each
     *  property's slot immediately after its preceding directive at that
     *  anchor, rather than moving every property to the model's beginning. */
    private emitModelDirective(directive: WorkspaceDirective): boolean {
        const file = this.includedFile(directive)
        if (file !== undefined && this.environmentFiles.has(file)) this.writeRelationshipsBeforeEnvironment()
        this.writtenDirectives.add(directive)
        const directives = (this.workspace.directives ?? []).filter(d => d.scope === 'model' || d.scope === 'modelProperties')
        const slot = directives.indexOf(directive) + 1
        const lines = this.modelPropertyLines
            .filter(line => Math.min(line.slot, directives.length) === slot)
            .map(line => ({ ...line, slot: 1 }))
        return this.emitPropertyLines(lines, [], [directive])
    }

    private serializeModel(): void {
        this.emit('model {')
        this.depth++

        const model = this.workspace.model
        this.unwrittenTopLevel = new Set([...model.people, ...model.softwareSystems].map(element => element.id))

        if (this.hasNestedGroups) {
            this.modelPropertyLines = this.modelPropertyLines.filter(line => line.key !== GROUP_SEPARATOR_KEY)
        }
        const directives = (this.workspace.directives ?? []).filter(d => d.scope === 'model' || d.scope === 'modelProperties')
        const initialLines = this.modelPropertyLines
            .filter(line => Math.min(line.slot, directives.length) === 0)
            .map(line => ({ ...line, slot: 0 }))
        if (this.emitPropertyLines(initialLines, [])) this.emitBlank()
        if (this.emitDirectives('model')) this.emitBlank()

        // Nested groups need the separator set before any group is written;
        // the model's own value is kept, as Group: style tags depend on it.
        if (this.hasNestedGroups) {
            this.serializeProperties({ [GROUP_SEPARATOR_KEY]: this.groupSeparator })
            this.emitBlank()
        }

        this.serializeGroupScope(this.topLevelGroups, element => {
            this.serializeModelElement(element)
            this.unwrittenTopLevel.delete(element.id)
            this.emitDirectivesAfter(element.id)
        })

        // Deployment environments, before the relationships that touch their
        // nodes and instances (those identifiers must be declared first)
        for (const env of model.deploymentEnvironments ?? []) {
            this.writeRelationshipsBeforeEnvironment()
            this.emitBlank()
            this.serializeDeploymentEnvironment(env)
            this.emitDirectivesAfter(env.id)
        }

        // Relationships, apart from those already written above an environment
        this.serializeRelationships(model.relationships.filter(rel => !this.relationshipsAbove.has(rel)))
        // Moving them all up can leave last the blank line that preceded them.
        if (this.relationshipsAbove.size > 0) {
            while (this.lines[this.lines.length - 1] === '') this.lines.pop()
        }

        this.depth--
        this.emit('}')
    }

    /**
     * Called just before a deployment environment is created: this file's own
     * `deploymentEnvironment`, or the `!include` of a file that declares one.
     * Structurizr copies a relationship onto container and software system
     * instances only as each instance is created, so a relationship between
     * model elements written below the environment never reaches its
     * deployment views (#231). This writes, in their order, the ones that can
     * move up to here: both endpoints are already declared, and everything
     * still to come is an `!include` of a file c4hero writes back that holds
     * no relationship creating one of the same element pairs (Structurizr
     * implies a relationship, or rejects a duplicate, by which came first).
     * Any other `!` line still to come (`!impliedRelationships`, an include
     * c4hero did not read, …) may change how a relationship is read, so then
     * nothing moves. Whatever is left is written at the end, as before.
     */
    private writeRelationshipsBeforeEnvironment(): void {
        const laterFiles = new Set<string>()
        for (const directive of this.workspace.directives ?? []) {
            if (directive.scope !== 'model' && directive.scope !== 'modelProperties') continue
            if (this.writtenDirectives.has(directive)) continue
            const file = this.includedFile(directive)
            if (file === undefined || this.readOnly.has(file)) return
            laterFiles.add(file)
        }
        const declaredLater = (id: string) => {
            const element = this.topLevelOf.get(id)
            // An endpoint c4hero does not know (an unresolved reference) is
            // taken to be declared with the file's own elements.
            if (element === undefined) return this.unwrittenTopLevel.size > 0
            return this.unwrittenTopLevel.has(element.id)
                || (element.sourcePath !== undefined && laterFiles.has(element.sourcePath))
        }
        const laterPairs = new Set(this.allRelationships
            .filter(rel => rel.sourcePath !== undefined && laterFiles.has(rel.sourcePath))
            .flatMap(rel => this.elementPairs(rel)))
        const movable = this.workspace.model.relationships.filter(rel => !this.relationshipsAbove.has(rel)
            && !this.touchesDeployment(rel)
            && !declaredLater(rel.sourceId) && !declaredLater(rel.destinationId)
            && !this.elementPairs(rel).some(pair => laterPairs.has(pair)))
        if (movable.length === 0) return
        for (const rel of movable) this.relationshipsAbove.add(rel)
        this.serializeRelationships(movable)
        this.emitBlank()
    }

    /** The element pairs a relationship connects in Structurizr: its own, and
     *  the implied ones between the endpoints' ancestors. */
    private elementPairs(rel: Relationship): string[] {
        const lineage = (id: string) => [id, ...(this.ancestorsOf.get(id) ?? [])]
        const pairs: string[] = []
        for (const source of lineage(rel.sourceId)) {
            for (const destination of lineage(rel.destinationId)) {
                if (lineage(source).includes(destination) || lineage(destination).includes(source)) continue
                pairs.push(`${source}\u0000${destination}`)
            }
        }
        return pairs
    }

    private touchesDeployment(rel: Relationship): boolean {
        return this.deploymentIds.has(rel.sourceId) || this.deploymentIds.has(rel.destinationId)
    }

    /** The file a root `!include` line reads, when c4hero loaded it. */
    private includedFile(directive: WorkspaceDirective): string | undefined {
        if (this.source !== null || directive.scope !== 'model') return undefined
        const path = includeTarget(directive.raw, null)
        return path !== null && this.included.has(path) ? path : undefined
    }

    private serializeRelationships(relationships: Relationship[]): void {
        if (relationships.length === 0) return
        this.emitBlank()
        for (const rel of relationships) {
            this.serializeRelationship(rel)
        }
    }

    private serializeGroupScope<T extends ModelElement>(
        scope: GroupScope<T>,
        serializeElement: (element: T) => void,
    ): void {
        let emitted = false
        for (const group of scope.roots) {
            if (emitted) this.emitBlank()
            this.serializeGroup(group, serializeElement)
            emitted = true
        }
        if (emitted && scope.ungrouped.length > 0) this.emitBlank()
        for (const element of scope.ungrouped) {
            serializeElement(element)
            emitted = true
        }
    }

    private serializeGroup<T extends ModelElement>(
        scoped: ScopedGroup<T>,
        serializeElement: (element: T) => void,
    ): void {
        this.emit(`group "${this.escapeString(scoped.group.name)}" {`)
        this.depth++
        let emitted = this.emitGroupDirectives(scoped.group.id)
        for (const child of scoped.children) {
            if (emitted) this.emitBlank()
            this.serializeGroup(child, serializeElement)
            emitted = true
        }
        if (emitted && scoped.members.length > 0) this.emitBlank()
        for (const element of scoped.members) {
            serializeElement(element)
            emitted = true
        }
        this.depth--
        this.emit('}')
        this.emitDirectivesAfter(scoped.group.id)
    }

    private serializeModelElement(element: Person | SoftwareSystem): void {
        if (element.type === 'person') this.serializePerson(element)
        else this.serializeSoftwareSystem(element)
    }

    // ─── Deployment ─────────────────────────────────────────────────

    private serializeDeploymentEnvironment(env: DeploymentEnvironment): void {
        this.emit(`deploymentEnvironment "${this.escapeString(env.name)}" {`)
        this.depth++
        for (let i = 0; i < env.deploymentNodes.length; i++) {
            if (i > 0) this.emitBlank()
            this.serializeDeploymentNode(env.deploymentNodes[i], env.sourcePath ?? null)
        }
        this.depth--
        this.emit('}')
    }

    /** `owner`: the environment's file, which its properties blocks belong to. */
    private serializeDeploymentNode(node: DeploymentNode, owner: string | null): void {
        const varName = this.idToVar.get(node.id)
        const extraTags = this.getExtraTags(node.tags, ['Element', 'Deployment Node'])
        const propertyBlock = this.deploymentPropertyBlock(node, owner)

        const parts: string[] = []
        parts.push('deploymentNode')
        parts.push(`"${this.escapeString(node.name)}"`)
        if (node.description || node.technology || extraTags) {
            parts.push(`"${this.escapeString(node.description ?? '')}"`)
        }
        if (node.technology || extraTags) {
            parts.push(`"${this.escapeString(node.technology ?? '')}"`)
        }
        if (extraTags) parts.push(`"${extraTags}"`)

        const prefix = varName ? `${varName} = ` : ''
        this.emit(`${prefix}${parts.join(' ')} {`)
        this.depth++

        if (node.instances !== undefined) this.emit(`instances ${/^\d+$/.test(node.instances) ? node.instances : `"${this.escapeString(node.instances)}"`}`)
        if (node.url) this.emit(`url "${this.escapeString(node.url)}"`)
        if (propertyBlock) this.serializePropertyBlock(propertyBlock)
        this.emitPerspectives(this.emittablePerspectives(node.perspectives))

        for (const infra of node.infrastructureNodes) {
            this.serializeInfrastructureNode(infra, owner)
        }
        for (const inst of node.softwareSystemInstances) {
            this.serializeElementInstance('softwareSystemInstance', inst, inst.softwareSystemId, ['Software System Instance'], owner)
        }
        for (const inst of node.containerInstances) {
            this.serializeElementInstance('containerInstance', inst, inst.containerId, ['Container Instance'], owner)
        }
        for (const child of node.children) {
            this.serializeDeploymentNode(child, owner)
        }

        this.depth--
        this.emit('}')
    }

    /** The properties block of a deployment node, infrastructure node or
     *  instance, which belongs to its environment's file, `owner`. */
    private deploymentPropertyBlock(el: { properties: Record<string, string>; propertyLayout?: PropertyLayout }, owner: string | null): PropertyBlock | null {
        return this.propertyBlock(this.emittableProperties(el.properties), el.propertyLayout, owner)
    }

    private serializeInfrastructureNode(infra: InfrastructureNode, owner: string | null): void {
        const varName = this.idToVar.get(infra.id)
        const extraTags = this.getExtraTags(infra.tags, ['Element', 'Infrastructure Node'])
        const propertyBlock = this.deploymentPropertyBlock(infra, owner)
        const perspectives = this.emittablePerspectives(infra.perspectives)
        const hasBlock = !!infra.url || propertyBlock !== null || perspectives.length > 0

        const parts: string[] = []
        parts.push('infrastructureNode')
        parts.push(`"${this.escapeString(infra.name)}"`)
        if (infra.description || infra.technology || extraTags) {
            parts.push(`"${this.escapeString(infra.description ?? '')}"`)
        }
        if (infra.technology || extraTags) {
            parts.push(`"${this.escapeString(infra.technology ?? '')}"`)
        }
        if (extraTags) parts.push(`"${extraTags}"`)

        const prefix = varName ? `${varName} = ` : ''
        if (hasBlock) {
            this.emit(`${prefix}${parts.join(' ')} {`)
            this.depth++
            if (infra.url) this.emit(`url "${this.escapeString(infra.url)}"`)
            if (propertyBlock) this.serializePropertyBlock(propertyBlock)
            this.emitPerspectives(perspectives)
            this.depth--
            this.emit('}')
        } else {
            this.emit(`${prefix}${parts.join(' ')}`)
        }
    }

    private serializeElementInstance(
        keyword: 'containerInstance' | 'softwareSystemInstance',
        inst: ContainerInstance | SoftwareSystemInstance,
        referencedId: string,
        defaultTags: string[],
        owner: string | null,
    ): void {
        const varName = this.idToVar.get(inst.id)
        const ref = this.idToVar.get(referencedId) ?? referencedId
        const extraTags = this.getExtraTags(inst.tags, defaultTags)
        const url = inst.url
        const propertyBlock = this.deploymentPropertyBlock(inst, owner)
        const perspectives = this.emittablePerspectives(inst.perspectives)
        const hasBlock = !!url || propertyBlock !== null || perspectives.length > 0

        const parts: string[] = [keyword, ref]
        if (extraTags) parts.push(`"${extraTags}"`)

        const prefix = varName ? `${varName} = ` : ''
        if (hasBlock) {
            this.emit(`${prefix}${parts.join(' ')} {`)
            this.depth++
            if (url) this.emit(`url "${this.escapeString(url)}"`)
            if (propertyBlock) this.serializePropertyBlock(propertyBlock)
            this.emitPerspectives(perspectives)
            this.depth--
            this.emit('}')
        } else {
            this.emit(`${prefix}${parts.join(' ')}`)
        }
    }

    private serializePerson(person: Person): void {
        const varName = this.idToVar.get(person.id)
        const extraTags = this.locationAwareTags(person, ['Element', 'Person'])
        const props = this.elementProperties(person)
        const propertyBlock = this.propertyBlock(props, person.propertyLayout, person.sourcePath ?? null, true, person.location)
        const hasProperties = propertyBlock !== null
        const perspectives = this.emittablePerspectives(person.perspectives)
        const hasBlock = !!person.url || hasProperties || perspectives.length > 0 || this.elementDirectives(person).length > 0

        const parts: string[] = []
        parts.push('person')
        parts.push(`"${this.escapeString(person.name)}"`)
        if (person.description || extraTags) {
            parts.push(`"${this.escapeString(person.description ?? '')}"`)
        }
        if (extraTags) parts.push(`"${extraTags}"`)

        const prefix = varName ? `${varName} = ` : ''

        if (hasBlock) {
            this.emit(`${prefix}${parts.join(' ')} {`)
            this.depth++
            for (const d of this.elementDirectives(person)) this.emit(d)
            if (person.url) this.emit(`url "${this.escapeString(person.url)}"`)
            if (propertyBlock) this.serializePropertyBlock(propertyBlock)
            this.emitPerspectives(perspectives)
            this.depth--
            this.emit('}')
        } else {
            this.emit(`${prefix}${parts.join(' ')}`)
        }
    }

    private serializeSoftwareSystem(sys: SoftwareSystem): void {
        const varName = this.idToVar.get(sys.id)
        const extraTags = this.locationAwareTags(sys, ['Element', 'Software System'])
        const props = this.elementProperties(sys)
        const propertyBlock = this.propertyBlock(props, sys.propertyLayout, sys.sourcePath ?? null, true, sys.location)
        const hasProperties = propertyBlock !== null
        const perspectives = this.emittablePerspectives(sys.perspectives)
        const hasBody = sys.containers.length > 0 || !!sys.url || hasProperties || perspectives.length > 0 || this.elementDirectives(sys).length > 0

        const parts: string[] = []
        parts.push('softwareSystem')
        parts.push(`"${this.escapeString(sys.name)}"`)
        if (sys.description || extraTags) {
            parts.push(`"${this.escapeString(sys.description ?? '')}"`)
        }
        if (extraTags) parts.push(`"${extraTags}"`)

        const prefix = varName ? `${varName} = ` : ''

        if (hasBody) {
            this.emit(`${prefix}${parts.join(' ')} {`)
            this.depth++

            for (const d of this.elementDirectives(sys)) this.emit(d)
            if (sys.url) this.emit(`url "${this.escapeString(sys.url)}"`)
            if (propertyBlock) this.serializePropertyBlock(propertyBlock)
            this.emitPerspectives(perspectives)

            const scope = this.containerGroups.get(sys.id)
            if (scope) this.serializeGroupScope(scope, container => this.serializeContainer(container))

            this.depth--
            this.emit('}')
        } else {
            this.emit(`${prefix}${parts.join(' ')}`)
        }
    }

    private serializeContainer(container: Container): void {
        const varName = this.idToVar.get(container.id)
        const extraTags = this.getExtraTags(container.tags, ['Element', 'Container'])
        const props = this.elementProperties(container)
        const propertyBlock = this.propertyBlock(props, container.propertyLayout, container.sourcePath ?? null, true)
        const hasProperties = propertyBlock !== null
        const perspectives = this.emittablePerspectives(container.perspectives)
        const hasBody = container.components.length > 0 || !!container.url || hasProperties || perspectives.length > 0 || this.elementDirectives(container).length > 0

        const parts: string[] = []
        parts.push('container')
        parts.push(`"${this.escapeString(container.name)}"`)
        if (container.description || container.technology || extraTags) {
            parts.push(`"${this.escapeString(container.description ?? '')}"`)
        }
        if (container.technology || extraTags) {
            parts.push(`"${this.escapeString(container.technology ?? '')}"`)
        }
        if (extraTags) parts.push(`"${extraTags}"`)

        const prefix = varName ? `${varName} = ` : ''

        if (hasBody) {
            this.emit(`${prefix}${parts.join(' ')} {`)
            this.depth++

            for (const d of this.elementDirectives(container)) this.emit(d)
            if (container.url) this.emit(`url "${this.escapeString(container.url)}"`)
            if (propertyBlock) this.serializePropertyBlock(propertyBlock)
            this.emitPerspectives(perspectives)
            const scope = this.componentGroups.get(container.id)
            if (scope) this.serializeGroupScope(scope, comp => this.serializeComponent(comp))

            this.depth--
            this.emit('}')
        } else {
            this.emit(`${prefix}${parts.join(' ')}`)
        }
    }

    private serializeComponent(comp: Component): void {
        const varName = this.idToVar.get(comp.id)
        const extraTags = this.getExtraTags(comp.tags, ['Element', 'Component'])
        const props = this.elementProperties(comp)
        const propertyBlock = this.propertyBlock(props, comp.propertyLayout, comp.sourcePath ?? null, true)
        const hasProperties = propertyBlock !== null
        const perspectives = this.emittablePerspectives(comp.perspectives)
        const hasBlock = !!comp.url || hasProperties || perspectives.length > 0 || this.elementDirectives(comp).length > 0

        const parts: string[] = []
        parts.push('component')
        parts.push(`"${this.escapeString(comp.name)}"`)
        if (comp.description || comp.technology || extraTags) {
            parts.push(`"${this.escapeString(comp.description ?? '')}"`)
        }
        if (comp.technology || extraTags) {
            parts.push(`"${this.escapeString(comp.technology ?? '')}"`)
        }
        if (extraTags) parts.push(`"${extraTags}"`)

        const prefix = varName ? `${varName} = ` : ''

        if (hasBlock) {
            this.emit(`${prefix}${parts.join(' ')} {`)
            this.depth++
            for (const d of this.elementDirectives(comp)) this.emit(d)
            if (comp.url) this.emit(`url "${this.escapeString(comp.url)}"`)
            if (propertyBlock) this.serializePropertyBlock(propertyBlock)
            this.emitPerspectives(perspectives)
            this.depth--
            this.emit('}')
        } else {
            this.emit(`${prefix}${parts.join(' ')}`)
        }
    }

    private serializeRelationship(rel: Relationship): void {
        const sourceRef = this.idToVar.get(rel.sourceId) ?? rel.sourceId
        const destRef = this.idToVar.get(rel.destinationId) ?? rel.destinationId

        const parts: string[] = []
        parts.push(`${sourceRef} -> ${destRef}`)
        // When technology is set, description must be emitted first (positional arg).
        // Emit an empty string for description if absent so technology lands in the right slot.
        if (rel.description || rel.technology) parts.push(`"${this.escapeString(rel.description ?? '')}"`)
        if (rel.technology) parts.push(`"${this.escapeString(rel.technology)}"`)

        const extraTags = this.getExtraTags(rel.tags, ['Relationship'])
        const props = this.relationshipProperties(rel)
        const propertyBlock = this.propertyBlock(props, rel.propertyLayout, rel.sourcePath ?? null, true)
        const hasProperties = propertyBlock !== null
        const perspectives = this.emittablePerspectives(rel.perspectives)
        const needsBlock = !!rel.url || hasProperties || perspectives.length > 0

        if (needsBlock) {
            // Use block form when url, properties, or perspectives are present
            this.emit(`${parts.join(' ')} {`)
            this.depth++
            if (rel.url) this.emit(`url "${this.escapeString(rel.url)}"`)
            if (propertyBlock) this.serializePropertyBlock(propertyBlock)
            this.emitPerspectives(perspectives)
            if (extraTags) this.emit(`tags "${extraTags}"`)
            this.depth--
            this.emit('}')
        } else if (extraTags) {
            // Inline form: tags are the 4th positional arg in Structurizr DSL.
            // All preceding slots must be filled, so rebuild with explicit slots.
            const inline = [
                `${sourceRef} -> ${destRef}`,
                `"${this.escapeString(rel.description ?? '')}"`,
                `"${this.escapeString(rel.technology ?? '')}"`,
                `"${extraTags}"`,
            ]
            this.emit(inline.join(' '))
        } else {
            this.emit(parts.join(' '))
        }
    }

    /** Perspectives that survive DSL string encoding without becoming blank.
     *  Structurizr requires both a non-blank name and a non-blank description
     *  ("A description must be specified"); value is optional. */
    private emittablePerspectives(perspectives?: readonly Perspective[]): Perspective[] {
        if (!perspectives || perspectives.length === 0) return []
        const result: Perspective[] = []
        for (const p of perspectives) {
            const name = this.escapeString(p.name.trim())
            const description = this.escapeString(p.description.trim())
            const value = p.value !== undefined ? this.escapeString(p.value.trim()) : ''
            if (!name || !description) continue
            result.push(value ? { name, description, value } : { name, description })
        }
        return result
    }

    /** Emit an already-escaped `perspectives { ... }` block if non-empty. */
    private emitPerspectives(items: readonly Perspective[]): void {
        if (items.length === 0) return
        this.emit('perspectives {')
        this.depth++
        for (const item of items) {
            if (item.value) {
                this.emit(`"${item.name}" "${item.description}" "${item.value}"`)
            } else {
                this.emit(`"${item.name}" "${item.description}"`)
            }
        }
        this.depth--
        this.emit('}')
    }

    // ─── Views ──────────────────────────────────────────────────────

    private serializeViews(): void {
        this.emit('views {')
        this.depth++

        const views = this.workspace.views
        let needsBlank = this.emitDirectives('views')

        // Skip parser-synthesised views — they exist to give the canvas
        // something to render when the DSL declares no views; serializing them
        // would mutate the source DSL.
        for (const view of views.systemLandscapeViews) {
            if (view.autoView) continue
            if (needsBlank) this.emitBlank()
            this.serializeView(view)
            needsBlank = true
        }

        for (const view of views.systemContextViews) {
            if (view.autoView) continue
            if (needsBlank) this.emitBlank()
            this.serializeView(view)
            needsBlank = true
        }

        for (const view of views.containerViews) {
            if (view.autoView) continue
            if (needsBlank) this.emitBlank()
            this.serializeView(view)
            needsBlank = true
        }

        for (const view of views.componentViews) {
            if (view.autoView) continue
            if (needsBlank) this.emitBlank()
            this.serializeView(view)
            needsBlank = true
        }

        for (const view of views.dynamicViews ?? []) {
            if (view.autoView) continue
            if (needsBlank) this.emitBlank()
            this.serializeDynamicView(view)
            needsBlank = true
        }

        for (const view of views.deploymentViews ?? []) {
            if (view.autoView) continue
            if (needsBlank) this.emitBlank()
            this.serializeView(view)
            needsBlank = true
        }

        // Styles — sanitize and filter once; emission reuses the result.
        const styles = this.emittableStyles(views.configuration)
        if (styles.elements.length > 0 || styles.relationships.length > 0) {
            if (needsBlank) this.emitBlank()
            this.serializeStyles(styles)
            needsBlank = true
        }

        // Themes
        if (views.configuration.themes && views.configuration.themes.length > 0) {
            if (needsBlank) this.emitBlank()
            this.emit(`themes ${views.configuration.themes.map(t => `"${this.escapeString(t)}"`).join(' ')}`)
        }

        this.depth--
        this.emit('}')
    }

    /** The description a view header carries after its key. A title the
     *  parser derived from it is Structurizr's description, not a title, so
     *  it goes back where it was read: the file keeps its form and the canvas
     *  its label, and no `title` replaces Structurizr's default one (#233). */
    private headerDescription(view: View): string | undefined {
        return view.autoTitle && view.key && view.title ? view.title : undefined
    }

    private serializeView(view: View): void {
        const parts: string[] = []

        if (view.type === 'systemLandscape') {
            parts.push('systemLandscape')
        } else if (view.type === 'systemContext') {
            parts.push('systemContext')
            if (view.softwareSystemId) {
                const ref = this.viewScopeRef(view.softwareSystemId)
                parts.push(ref)
            }
        } else if (view.type === 'container') {
            parts.push('container')
            if (view.softwareSystemId) {
                const ref = this.viewScopeRef(view.softwareSystemId)
                parts.push(ref)
            }
        } else if (view.type === 'component') {
            parts.push('component')
            if (view.containerId) {
                const ref = this.viewScopeRef(view.containerId)
                parts.push(ref)
            }
        } else if (view.type === 'deployment') {
            parts.push('deployment')
            if (view.softwareSystemId) {
                parts.push(this.viewScopeRef(view.softwareSystemId))
            } else {
                parts.push('*')
            }
            parts.push(`"${this.escapeString(view.environment ?? '')}"`)
        }

        // Skip parser-synthesised keys so DSL without explicit view keys
        // roundtrips byte-identical. A header description needs the key slot
        // before it, so a key generated for an unusable one is written then.
        const headerDescription = this.headerDescription(view)
        if (shouldWriteViewKey(view)) parts.push(`"${this.escapeString(view.key)}"`)
        if (headerDescription) parts.push(`"${this.escapeString(headerDescription)}"`)

        this.emit(`${parts.join(' ')} {`)
        this.depth++

        // Structurizr view headers use the second optional string as a
        // description, not a title. Emit titles with the standard child keyword.
        if (view.title && !view.autoTitle) {
            this.emit(`title "${this.escapeString(view.title)}"`)
        }

        // Description, unless the header already carries it. An empty one
        // still blanks a header description, as it does in Structurizr.
        if (view.description !== undefined && view.description !== headerDescription && (view.description || headerDescription)) {
            this.emit(`description "${this.escapeString(view.description)}"`)
        }

        // Elements
        const hasWildcard = view.elements.some(e => e.id === '*')
        const rules = this.ruleLines(view)
        if (hasWildcard) {
            this.emit('include *')
            for (const line of rules.inOrder) this.emit(line)
        } else if (hasViewRules(view)) {
            this.serializeRuleIncludes(view, rules.inOrder)
        } else {
            for (const el of view.elements) {
                const ref = this.idToVar.get(el.id) ?? el.id
                this.emit(`include ${ref}`)
            }
            // A plain view's rules select relationships only.
            for (const line of rules.inOrder) this.emit(line)
        }
        // A relationship exclude after everything else stays there: an
        // element included after it would bring its relationships back.
        for (const line of rules.trailing) this.emit(line)

        // Structurizr relationship expressions are the portable way to retain
        // a per-view hidden edge without removing either endpoint. The view's
        // own `exclude "a -> b"` lines go back as written: `* -> *` also hides
        // implied relationships and ones added later, which one line per
        // relationship it matches today would not (#230). A relationship
        // hidden on the canvas gets a line for its pair unless one of those
        // already hides it.
        const exclusions = view.excludedRelationshipExpressions ?? []
        const excludedPairs = new Set<string>()
        const ref = (id: string) => (id === '*' ? '*' : this.idToVar.get(id) ?? id)
        for (const exclusion of exclusions) excludedPairs.add(`${ref(exclusion.sourceId)} -> ${ref(exclusion.destinationId)}`)
        for (const id of view.excludedRelationshipIds ?? []) {
            const rel = this.workspace.model.relationships.find(r => r.id === id)
            if (!rel || exclusions.some(x => exclusionMatches(x, rel.sourceId, rel.destinationId))) continue
            excludedPairs.add(`${ref(rel.sourceId)} -> ${ref(rel.destinationId)}`)
        }
        for (const pair of excludedPairs) this.emit(`exclude "${pair}"`)

        this.serializeAnimation(view, hasWildcard)

        // Auto layout
        if (view.autoLayout) {
            this.serializeAutoLayout(view.autoLayout)
        }

        this.depth--
        this.emit('}')
    }

    /** The view's `animation` block. A step names only elements the view
     *  still shows (any known element in a wildcard view), each at most once
     *  as Structurizr requires; a step left empty, or on a deployment view left
     *  with only deployment nodes, is dropped (TEA-411). */
    private serializeAnimation(view: View, hasWildcard: boolean): void {
        if (!view.animation) return
        const shown = new Set(view.elements.map(e => e.id))
        const seen = new Set<string>()
        const steps: string[][] = []
        const nodeIds = view.type === 'deployment'
            ? (this.deploymentNodeIdSet ??= deploymentNodeIds(this.workspace.model))
            : new Set<string>()
        for (const step of view.animation) {
            const stepSeen = new Set<string>()
            const kept = step.filter(id => {
                if (seen.has(id) || stepSeen.has(id) || !this.idToVar.has(id) || !(hasWildcard || shown.has(id))) return false
                stepSeen.add(id)
                return true
            })
            // Structurizr rejects a deployment step that names only
            // deployment nodes: it needs an instance or infrastructure node.
            // A dropped step names nothing, so its ids stay free for later steps.
            if (kept.length === 0 || isNodeOnlyStep(kept, nodeIds)) continue
            for (const id of kept) seen.add(id)
            steps.push(kept)
        }
        if (steps.length === 0) return
        this.emit('animation {')
        this.depth++
        for (const step of steps) this.emit(step.map(id => this.idToVar.get(id)!).join(' '))
        this.depth--
        this.emit('}')
    }

    /** Dynamic views serialize as an ordered list of interaction steps
     *  (`source -> destination "description"`), not as include lines. */
    private serializeDynamicView(view: View): void {
        const parts: string[] = ['dynamic']
        const scopeId = view.softwareSystemId ?? view.containerId
        if (scopeId) {
            parts.push(this.viewScopeRef(scopeId))
        } else {
            parts.push('*')
        }
        const headerDescription = this.headerDescription(view)
        if (shouldWriteViewKey(view)) parts.push(`"${this.escapeString(view.key)}"`)
        if (headerDescription) parts.push(`"${this.escapeString(headerDescription)}"`)

        this.emit(`${parts.join(' ')} {`)
        this.depth++

        if (view.title && !view.autoTitle) this.emit(`title "${this.escapeString(view.title)}"`)
        if (view.description !== undefined && view.description !== headerDescription && (view.description || headerDescription)) {
            this.emit(`description "${this.escapeString(view.description)}"`)
        }

        const relById = new Map(this.workspace.model.relationships.map(r => [r.id, r]))
        const steps = view.relationships.filter(step => relById.has(step.id))

        const emitStep = (step: typeof steps[number]) => {
            const rel = relById.get(step.id)!
            // Steps carry their own endpoints in travel order: a response
            // step runs against the relationship's direction, and a
            // hierarchy-implied step connects different granularity than the
            // backing relationship. Older workspaces without step endpoints
            // fall back to the relationship's, reversed for responses.
            const fromId = step.sourceId
                ?? (step.response ? rel.destinationId : rel.sourceId)
            const toId = step.destinationId
                ?? (step.response ? rel.sourceId : rel.destinationId)
            const sourceRef = this.idToVar.get(fromId) ?? fromId
            const destRef = this.idToVar.get(toId) ?? toId
            const description = step.description ?? rel.description
            const line = description
                ? `${sourceRef} -> ${destRef} "${this.escapeString(description)}"`
                : `${sourceRef} -> ${destRef}`
            this.emit(line)
        }

        // Re-emit parallel-sequence brace groups. Structurizr's counter
        // clones at `{` and reverts at `}` (branches renumber from the same
        // base, as does the step after the groups), so a stored order
        // sequence like 1,2,3,2,2 or nested 1,2,3,3,2 is only reproducible
        // with braces. Reconstruct the minimal brace tree that reproduces
        // the exact orders; fall back to flat emission only when no valid
        // Structurizr brace tree can produce the orders (e.g. non-numeric).
        const tree = this.parallelTreeFor(steps)
        if (tree) {
            const emitTree = (nodes: ParallelStepNode[]) => {
                for (const node of nodes) {
                    if (node.parallel) {
                        this.emit('{')
                        this.depth++
                        emitTree(node.children)
                        this.depth--
                        this.emit('}')
                    } else {
                        emitStep(node.step)
                    }
                }
            }
            emitTree(tree)
        } else {
            steps.forEach(emitStep)
        }

        if (view.autoLayout) {
            this.serializeAutoLayout(view.autoLayout)
        }

        this.depth--
        this.emit('}')
    }

    /** Partition dynamic-view steps into a tree of plain steps and `{ ... }`
     *  parallel-sequence brace groups whose reparse reproduces the stored
     *  orders exactly (including nested parallel groups).
     *
     *  At any point where `order[i]` equals `counter + 1`:
     *  - If a later step `j` in the current range drops back to `order[i]`
     *    (meaning `steps[i..j-1]` must revert the counter to `counter` before
     *    `j` starts), wrap `steps[i..j-1]` in a `{ ... }` parallel block and
     *    recursively reconstruct inside it with base `counter`; after closing
     *    `}`, `counter` stays reverted and parsing resumes at `j`.
     *  - Otherwise emit `steps[i]` directly and advance `counter`.
     *  Returns null when no Structurizr brace tree can produce the orders. */
    private parallelTreeFor(steps: RelationshipInView[]): ParallelStepNode[] | null {
        const orders = steps.map(step => {
            const n = Number(step.order)
            return Number.isInteger(n) && n > 0 ? n : null
        })
        if (orders.some(o => o === null)) return steps.length === 0 ? [] : null
        const ints = orders as number[]

        const build = (start: number, end: number, baseCounter: number): ParallelStepNode[] | null => {
            const nodes: ParallelStepNode[] = []
            let i = start
            let counter = baseCounter
            while (i < end) {
                const expected = counter + 1
                if (ints[i] !== expected) return null

                // Find the first later step within [i+1, end) that drops back
                // to or below `expected`. If it drops STRICTLY below `expected`
                // we cannot express it within this scope. If it equals
                // `expected`, `steps[i..j-1]` is a parallel branch that reverts
                // the counter to `counter` so `j` restarts at `expected`.
                let branchEnd = -1
                for (let j = i + 1; j < end; j++) {
                    if (ints[j] < expected) return null
                    if (ints[j] === expected) {
                        branchEnd = j
                        break
                    }
                }

                if (branchEnd !== -1) {
                    const children = build(i, branchEnd, counter)
                    if (!children) return null
                    nodes.push({ parallel: true, children })
                    i = branchEnd
                    // Closing `}` reverts the counter back to `counter`.
                } else {
                    nodes.push({ parallel: false, step: steps[i] })
                    counter = expected
                    i += 1
                }
            }
            return nodes
        }

        return build(0, steps.length, 0)
    }

    /** A view's scope as its header writes it: the element's variable, or,
     *  for a scope the parser could not resolve, the ref as written — quoted
     *  unless it is a bare (possibly dotted) identifier. Unquoted, a string
     *  scope such as `Containers of A` reads back as three header words and
     *  shifts the view's key and description (#232). Structurizr strips the
     *  quotes, so quoting never changes what it resolves. */
    private viewScopeRef(id: string): string {
        const ref = this.idToVar.get(id)
        if (ref !== undefined) return ref
        return id.split('.').every(segment => IDENTIFIER_PATTERN.test(segment)) ? id : `"${this.escapeString(id)}"`
    }

    private serializeAutoLayout(layout: AutoLayout): void {
        const parts: string[] = ['autoLayout']

        if (layout.direction !== 'TB' || layout.rankSeparation !== undefined || layout.nodeSeparation !== undefined) {
            // Structurizr accepts only lowercase rank directions (tb|bt|lr|rl)
            // and rejects the uppercase form c4hero stores internally.
            parts.push(layout.direction.toLowerCase())
        }

        if (layout.rankSeparation !== undefined) {
            parts.push(String(layout.rankSeparation))
        }

        if (layout.nodeSeparation !== undefined) {
            parts.push(String(layout.nodeSeparation))
        }

        this.emit(parts.join(' '))
    }

    /** The view's rule lines, in the order they were written: `include *`
     *  and each include rule, with each exclude rule before the ones it
     *  precedes. A relationship exclude after every include is `trailing`, for
     *  the very end of the view. A rule names elements by their DSL
     *  identifier, as every other line does. */
    private ruleLines(view: View): { inOrder: string[]; trailing: string[] } {
        const word = (raw: string) => mapRuleIdentifiers(raw, ref => this.idToVar.get(ref))
        const statements = ruleStatements(view)
        // After the last include, nothing is left for an exclude to hide.
        const lastInclude = statements.reduce((last, statement, at) => (statement.kind === 'exclude' ? last : at), -1)
        const inOrder: string[] = []
        const trailing: string[] = []
        statements.forEach((statement, at) => {
            if (statement.kind === 'all') inOrder.push('include *')
            else if (statement.kind === 'include') inOrder.push(`include ${word(statement.raw)}`)
            else if (at > lastInclude && isRelationshipRule(statement.raw)) trailing.push(`exclude ${word(statement.raw)}`)
            else inOrder.push(`exclude ${word(statement.raw)}`)
        })
        return { inOrder, trailing }
    }

    /** The include and exclude lines of a view with rules: `include *` and
     *  include expressions. Each rule is written back as written (the
     *  wildcard as `*`), so elements added to the model later still reach
     *  the view (#230, TEA-326): `include *`, then the rule lines in the
     *  order they were written (ruleLines). Around them:
     *  - `include` for each element the view shows that no rule would add
     *    (added on the canvas, or by its own `include`), and for each shown
     *    element with an `include` line of its own. A container or component
     *    of a software system a rule adds goes before the rules: Structurizr
     *    never shows a system together with what is inside it, keeps
     *    whichever comes first and skips the other.
     *  - `exclude` for each element hidden on purpose (by an `exclude` line,
     *    or on the canvas) that still exists and is not shown, whether or not
     *    c4hero's own expansion would add it. An element the wildcard would
     *    add that the view does not show yet gets no line: Structurizr shows
     *    it, and so does c4hero once the file is reopened.
     *  - `exclude` for an element the wildcard adds that is the parent or
     *    child of one included after it (a sibling container, in a component
     *    view, of a component shown in its place). Structurizr would keep
     *    the container and skip the component; the canvas shows the
     *    component. Writing that component before `include *` instead is an
     *    error in Structurizr.
     *  Statements apply in order, so the excludes come before the includes
     *  after the wildcard: hiding a container makes room for one of its
     *  components. */
    private serializeRuleIncludes(view: View, ruleLines: string[]): void {
        const expanded = ruleElements(this.wildcardModel, view)
        const expandedIds = new Set(expanded)
        const systemOf = enclosingSystems(this.wildcardModel)
        const explicit = new Set(view.includedElementIds ?? [])
        const shownIds = new Set(view.elements.map(e => e.id))
        const before: string[] = []
        const after: string[] = []
        for (const id of shownIds) {
            if (expandedIds.has(id) && !explicit.has(id)) continue
            const system = systemOf.get(id)
            if (system !== undefined && expandedIds.has(system)) before.push(id)
            else after.push(id)
        }
        for (const id of before) this.emit(`include ${this.idToVar.get(id) ?? id}`)
        for (const line of ruleLines) this.emit(line)
        const displacedBy = hierarchyGuard(this.wildcardModel, view, after)
        const excluded = new Set<string>()
        for (const id of [...view.excludedElementIds ?? [], ...expanded.filter(id => displacedBy.clashes(id))]) {
            const ref = this.idToVar.get(id)
            if (ref === undefined || shownIds.has(id) || excluded.has(id)) continue
            excluded.add(id)
            this.emit(`exclude ${ref}`)
        }
        for (const id of after) this.emit(`include ${this.idToVar.get(id) ?? id}`)
    }

    // ─── Styles ─────────────────────────────────────────────────────

    /**
     * Styles whose tag survives sanitization, paired with the sanitized
     * selector so it is computed exactly once. A selector that sanitizes to
     * nothing (e.g. a tag of only commas) would emit `element "" {`, which
     * the real parser rejects ("A tag must be specified") — skip it instead.
     */
    private emittableStyles(config: ViewConfiguration): {
        elements: Array<{ style: ElementStyle; tag: string }>
        relationships: Array<{ style: RelationshipStyle; tag: string }>
    } {
        const sanitize = <T extends { tag: string }>(styles: T[]) =>
            styles
                .map(style => ({ style, tag: this.sanitizeTag(style.tag) }))
                .filter(s => s.tag.length > 0)
        return {
            elements: sanitize(config.styles.elements),
            relationships: sanitize(config.styles.relationships),
        }
    }

    private serializeStyles(styles: ReturnType<SerializerContext['emittableStyles']>): void {
        this.emit('styles {')
        this.depth++

        let needsBlank = false

        for (const { style, tag } of styles.elements) {
            if (needsBlank) this.emitBlank()
            this.serializeElementStyle(style, tag)
            needsBlank = true
        }

        for (const { style, tag } of styles.relationships) {
            if (needsBlank) this.emitBlank()
            this.serializeRelationshipStyle(style, tag)
            needsBlank = true
        }

        this.depth--
        this.emit('}')
    }

    private serializeElementStyle(style: ElementStyle, tag: string): void {
        this.emit(`element "${tag}" {`)
        this.depth++

        if (style.background !== undefined) this.emit(`background ${style.background}`)
        if (style.color !== undefined) this.emit(`color ${style.color}`)
        if (style.shape !== undefined) this.emit(`shape ${style.shape}`)
        if (style.fontSize !== undefined) this.emit(`fontSize ${style.fontSize}`)
        if (style.border !== undefined) this.emit(`border ${style.border}`)
        if (style.opacity !== undefined) this.emit(`opacity ${style.opacity}`)
        if (style.icon !== undefined) this.emit(`icon "${this.escapeString(style.icon)}"`)
        if (style.stroke !== undefined) this.emit(`stroke ${style.stroke}`)
        if (style.strokeWidth !== undefined) this.emit(`strokeWidth ${style.strokeWidth}`)

        this.depth--
        this.emit('}')
    }

    private serializeRelationshipStyle(style: RelationshipStyle, tag: string): void {
        this.emit(`relationship "${tag}" {`)
        this.depth++

        if (style.color !== undefined) this.emit(`color ${style.color}`)
        if (style.thickness !== undefined) this.emit(`thickness ${style.thickness}`)
        if (style.dashed !== undefined) this.emit(`dashed ${style.dashed}`)
        if (style.fontSize !== undefined) this.emit(`fontSize ${style.fontSize}`)
        if (style.opacity !== undefined) this.emit(`opacity ${style.opacity}`)

        this.depth--
        this.emit('}')
    }

    // ─── Helpers ────────────────────────────────────────────────────

    /**
     * Encode a value as the body of a Structurizr double-quoted string.
     *
     * Structurizr's tokenizer (verified against structurizr-java 5.0.2)
     * recognises exactly two escapes inside a quoted string: `\"` and `\n`.
     * Every other backslash is kept verbatim — `\\` is NOT collapsed to a
     * single backslash the way JSON does it, and after a missed escape the
     * tokenizer consumes only the backslash, re-examining the next char.
     * Emitting JSON-style escapes therefore corrupts the value rather than
     * protecting it.
     *
     * A backslash before a quote IS representable: the quote's own `\"`
     * escape leaves the backslash a literal miss, so raw `a\"b` emits as
     * `a\\"b` and decodes back exactly. Because there is no way to escape a
     * backslash itself, it stays unrepresentable in two positions where it
     * would be read as (part of) an escape:
     *
     *   - immediately before an `n` (any run length — `\\n` still decodes
     *     as literal-backslash + newline), and
     *   - at the very end of the value, where it escapes the closing quote
     *     and swallows the rest of the line ("Too many tokens").
     *
     * Those backslashes are dropped. Everything else round-trips exactly.
     * The drop is silent for now; surfacing a save-time warning is TEA-169.
     */
    private escapeString(s: string): string {
        // One pass, so nothing can re-process its own output — and note what is
        // deliberately NOT here: backslashes are not escaped. `\` is only
        // meaningful to Structurizr's lexer before `"` or `n`; anywhere else it
        // is a literal that must survive byte-for-byte (`C:\Program Files`).
        // That also makes the interesting case right: the value `a\"` emits
        // `a\\"`, which the lexer reads as a literal `\` followed by the escape
        // `\"`. Escaping backslashes would corrupt every Windows path in a
        // model. Proved against the real parser by "stores backslash-before-
        // quote byte-exactly" in structurizr-conformance.test.ts.
        return representable(s).replace(/\r\n|[\r\n"]/g, m => (m === '"' ? '\\"' : '\\n'))
    }

    /**
     * Structurizr splits a tag string on commas, so a tag containing a comma
     * would silently become two tags. Drop commas rather than corrupt the set
     * (warning the user about the rename is TEA-169). Values still go through
     * escapeString like every other quoted string. Element tags and style tag
     * selectors both use this, so a style keyed on "has,comma" stays attached
     * to the element's renamed "hascomma" tag.
     */
    private sanitizeTag(tag: string): string {
        return this.escapeString(tag.replace(/,/g, ''))
    }

    private getExtraTags(tags: string[], defaults: string[]): string | undefined {
        const extra = tags
            .filter(t => !defaults.includes(t))
            .map(t => this.sanitizeTag(t))
            .filter(t => t.length > 0)
        if (extra.length === 0) return undefined
        return extra.join(',')
    }
}
