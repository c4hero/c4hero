// Conformance tests against the REAL Structurizr parser.
//
// Every other test in this directory checks c4hero against itself:
// `parse(serialize(x)) === x`. That invariant held perfectly while the
// serializer emitted DSL that Structurizr rejected or silently misread
// (GH #109) — a parser and serializer that agree with each other prove
// nothing about agreeing with anyone else.
//
// These tests use the Structurizr CLI as an independent oracle. They skip
// when it is not installed so local `npm test` stays fast; CI installs it
// into .structurizr-cli/ (the default path below) and sets
// STRUCTURIZR_CONFORMANCE=1, so a missing CLI fails there instead of
// skipping. Set STRUCTURIZR_CLI to point at an install elsewhere. Use the
// same pinned version as ci.yml — the encoding rules were verified against
// this release, so "latest" can drift from the oracle CI enforces:
//
//   curl -sSL -o cli.zip \
//     https://github.com/structurizr/cli/releases/download/v2025.11.09/structurizr-cli.zip
//   unzip cli.zip -d .structurizr-cli && chmod +x .structurizr-cli/structurizr.sh
//
// Note that validation alone is NOT sufficient. `container "X:\\"` passes
// validation and stores `X:\" ` — a corrupted value, no error. Anything
// asserting round-trip safety has to compare the value the real parser
// actually stored, which is why exportModel() exists below.

import { describe, it, expect, vi } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { serializeDSL, parseDSL } from '@/lib/dsl'
import { createBigBankSample } from '@/lib/templates/bigBank'
import { createMicroservicesTemplate } from '@/lib/templates/microservices'
import { createMonolithTemplate } from '@/lib/templates/monolith'
import { createEventDrivenTemplate } from '@/lib/templates/eventDriven'
import type { DeploymentNode, Workspace } from '@/types/model'
import { buildBuildUpFrames, buildUpRelationshipIds } from '@/lib/buildUpPlayback'
import { deploymentViewRelationships } from '@/lib/deployment'
import { generateWorkspace, type RelaxOptions } from './fuzz/generateWorkspace'
import { representable } from './encoding'
import { validateForStructurizr } from '@/lib/structurizrValidation'
import { loadWorkspaceDocument } from '@/lib/workspaceDocument'
import { planIncludedWrites, serializeRoot } from '@/lib/includeWriteback'
import { wildcardImpliedRelationships } from './wildcard'
import { useWorkspaceStore } from '@/store/workspace'

const CLI = process.env.STRUCTURIZR_CLI ?? join(process.cwd(), '.structurizr-cli', 'structurizr.sh')
const CLI_AVAILABLE = existsSync(CLI)

// Every CLI call starts a JVM, which takes 1 to 2.5 s on a fast machine and
// more on a loaded CI runner. A test with two or three calls sits close to
// vitest's 5 s default and has timed out there, so the whole file gets a
// timeout sized for the JVM. Tests that pass a longer one keep it.
vi.setConfig({ testTimeout: 30_000 })

function withTempDsl<T>(dsl: string, fn: (dir: string, file: string) => T): T {
    const dir = mkdtempSync(join(tmpdir(), 'c4hero-conformance-'))
    try {
        const file = join(dir, 'workspace.dsl')
        writeFileSync(file, dsl, 'utf8')
        return fn(dir, file)
    } finally {
        rmSync(dir, { recursive: true, force: true })
    }
}

/** Run the real parser over `dsl`. Returns its complaint, or null if accepted. */
function validate(dsl: string): string | null {
    return withTempDsl(dsl, (_dir, file) => {
        try {
            execFileSync(CLI, ['validate', '-w', file], { encoding: 'utf8', stdio: 'pipe' })
            return null
        } catch (err) {
            const e = err as { stdout?: string; stderr?: string; message: string }
            return (e.stdout ?? '') + (e.stderr ?? '') || e.message
        }
    })
}

/** Parse with the real parser and return the model it actually built. */
function exportModel(dsl: string, includes: Record<string, string> = {}): Record<string, never> | Record<string, unknown> {
    return withTempDsl(dsl, (dir, file) => {
        for (const [name, text] of Object.entries(includes)) writeFileSync(join(dir, name), text, 'utf8')
        const out = join(dir, 'out')
        execFileSync(CLI, ['export', '-w', file, '-f', 'json', '-o', out], { stdio: 'pipe' })
        const json = readdirSync(out).find(f => f.endsWith('.json'))
        if (!json) throw new Error('Structurizr CLI produced no JSON export')
        return JSON.parse(readFileSync(join(out, json), 'utf8'))
    })
}

/** Names of every container the real parser found, in declaration order. */
function containerNames(model: Record<string, unknown>): string[] {
    const m = model.model as { softwareSystems?: { containers?: { name: string }[] }[] } | undefined
    return (m?.softwareSystems ?? []).flatMap(s => (s.containers ?? []).map(c => c.name))
}

function systemNamed(model: Record<string, unknown>, name: string) {
    const m = model.model as { softwareSystems?: { name: string; tags?: string; properties?: Record<string, string> }[] } | undefined
    return (m?.softwareSystems ?? []).find(s => s.name === name)
}

interface ExportedRelationship {
    description?: string
    technology?: string
    url?: string
    tags?: string
    properties?: Record<string, string>
}

/** Every relationship the real parser stored (it hangs them off the source element). */
function allRelationships(model: Record<string, unknown>): ExportedRelationship[] {
    const m = model.model as {
        people?: { relationships?: ExportedRelationship[] }[]
        softwareSystems?: { relationships?: ExportedRelationship[] }[]
    } | undefined
    return [
        ...(m?.people ?? []).flatMap(p => p.relationships ?? []),
        ...(m?.softwareSystems ?? []).flatMap(s => s.relationships ?? []),
    ]
}

/** A workspace whose strings exercise everything Structurizr's tokenizer treats specially. */
function hostileWorkspace(): Workspace {
    return {
        name: 'Hostile',
        description: '',
        model: {
            people: [
                {
                    id: 'user', type: 'person', name: 'Ops User',
                    tags: ['Element', 'Person'], properties: {},
                },
            ],
            softwareSystems: [
                {
                    id: 'sys', type: 'softwareSystem', name: 'Example System',
                    tags: ['Element', 'Software System', 'has,comma', 'has"quote'],
                    properties: {}, owner: 'Platform Team', location: 'External',
                    status: 'Live',
                    containers: [
                        // The exact values from GH #109.
                        {
                            id: 'folder', type: 'container', name: 'Shared Folder X:\\',
                            description: "HOST-01 'U:\\'", technology: 'File System',
                            tags: ['Element', 'Container'], properties: {}, components: [],
                        },
                        {
                            id: 'quoted', type: 'container', name: 'Say "hi"',
                            description: 'ends with backslash \\', technology: 'C:\\Program Files',
                            tags: ['Element', 'Container'], properties: {}, components: [],
                        },
                        {
                            id: 'newline', type: 'container', name: 'two\nlines',
                            description: 'tab\there', technology: 'literal \\n not newline',
                            tags: ['Element', 'Container'], properties: {}, components: [],
                        },
                        // Backslash immediately before a quote — representable
                        // (emitted as `\\"`, decoded as literal-\ + quote).
                        {
                            id: 'bsq', type: 'container', name: 'see "manual\\"',
                            description: 'backslash before quote', technology: 'a\\"b',
                            tags: ['Element', 'Container'], properties: {}, components: [],
                        },
                    ],
                },
            ],
            relationships: [
                // Exercises every relationship field the serializer must encode:
                // description/technology (with hostile strings), the
                // property-encoded lineStyle/interactionStyle, url, a tag with
                // a comma, and a user property.
                {
                    id: 'rel1', sourceId: 'user', destinationId: 'sys',
                    description: 'Reads the "daily"\nreport', technology: 'SMB 3.0',
                    tags: ['Relationship', 'nightly,batch'],
                    properties: { 'sync.source': 'ldap' },
                    interactionStyle: 'Asynchronous', lineStyle: 'Orthogonal',
                    url: 'https://example.com/share',
                },
            ],
            groups: [],
        },
        views: {
            systemLandscapeViews: [], systemContextViews: [], containerViews: [], componentViews: [],
            configuration: { styles: { elements: [], relationships: [] } },
        },
    }
}

describe.skipIf(!CLI_AVAILABLE)('Structurizr conformance (real CLI)', () => {
    it('preserves workspace properties in the real parser export (#219)', () => {
        const { workspace, errors } = parseDSL(`workspace "W" {
            properties {
                "team" "platform"
                "c4hero.statuses" "Proposed, Under review"
            }
            model { s = softwareSystem "S" }
            properties { "region" "eu" }
        }`)
        expect(errors).toEqual([])
        const saved = serializeDSL(workspace)
        expect(exportModel(saved).properties).toMatchObject(workspace.properties!)
    })

    it('preserves unquoted and model-level properties in the real parser export', () => {
        const { workspace, errors } = parseDSL(`workspace "W" {
            properties {
                team platform
                "port" 8080
                api.version 1.2
                123 numeric
            }
            model {
                properties {
                    owner architecture
                }
                s = softwareSystem "S"
            }
        }`)
        expect(errors).toEqual([])
        const saved = serializeDSL(workspace)
        const exported = exportModel(saved) as { properties?: object; model?: { properties?: object } }
        expect(exported.properties).toMatchObject({ team: 'platform', port: '8080', 'api.version': '1.2', '123': 'numeric' })
        expect(exported.model?.properties).toMatchObject({ owner: 'architecture' })
    })

    it.each([false, true])('preserves model overrides against real includes (root last: %s)', async (rootLast) => {
        const properties = 'properties {\n"team" "root"\n}'
        const body = rootLast
            ? `s = softwareSystem "S"\n!include defaults.dsl\n${properties}`
            : `${properties}\n!include defaults.dsl\ns = softwareSystem "S"`
        const source = `workspace {\nmodel {\n${body}\n}\nviews {\n}\n}`
        const includes = { 'defaults.dsl': 'properties {\n"team" "included"\n}\n' }
        const loaded = await loadWorkspaceDocument({ content: source, readInclude: async () => includes['defaults.dsl'] })
        expect(loaded.errors).toEqual([])
        const savedIncludes = Object.fromEntries(planIncludedWrites(loaded.workspace).map(write => [write.path, write.content]))
        const original = exportModel(source, includes) as { model: { properties: object } }
        const saved = exportModel(serializeRoot(loaded.workspace), savedIncludes) as { model: { properties: object } }
        expect(saved.model.properties).toEqual(original.model.properties)
        expect(saved.model.properties).toMatchObject({ team: rootLast ? 'root' : 'included' })
    })

    it('keeps a custom group separator so Group: tags still match (TEA-349)', () => {
        const source = `workspace {\nmodel {\nproperties {\n"structurizr.groupSeparator" "|"\n}\n`
            + `group "Outer" {\ngroup "Inner" {\ns = softwareSystem "S"\n}\n}\n}\nviews {\n}\n}`
        const saved = serializeDSL(parseDSL(source).workspace)
        type Exported = { model: { softwareSystems: { group?: string }[] } }
        const groupOf = (dsl: string) => (exportModel(dsl) as Exported).model.softwareSystems[0].group
        expect(groupOf(saved)).toBe(groupOf(source))
        expect(groupOf(saved)).toBe('Outer|Inner')
    })

    it.each([false, true])('preserves element property includes (root last: %s) (TEA-349)', async (rootLast) => {
        const block = rootLast ? '!include p.dsl\n"team" "root"' : '"team" "root"\n!include p.dsl'
        const source = `workspace {\nmodel {\nu = person "U" {\nproperties {\n${block}\n}\n}\n}\nviews {\n}\n}`
        const includes = { 'p.dsl': '"team" "included"\n' }
        const loaded = await loadWorkspaceDocument({ content: source, readInclude: async () => includes['p.dsl'] })
        expect(loaded.errors).toEqual([])
        type Exported = { model: { people: { properties: object }[] } }
        const original = exportModel(source, includes) as Exported
        const saved = exportModel(serializeRoot(loaded.workspace), includes) as Exported
        expect(saved.model.people[0].properties).toEqual(original.model.people[0].properties)
        expect(saved.model.people[0].properties).toMatchObject({ team: rootLast ? 'root' : 'included' })
    })

    it.each([false, true])('keeps a separate plain property block (root last: %s)', async (rootLast) => {
        const plain = 'properties {\n"team" "same"\n}'
        const include = 'properties {\n!include p.dsl\n}'
        const blocks = rootLast ? `${include}\n${plain}` : `${plain}\n${include}`
        const source = `workspace {\nmodel {\nu = person "U" {\n${blocks}\n}\n}\nviews {\n}\n}`
        const loaded = await loadWorkspaceDocument({ content: source, readInclude: async () => '"team" "same"\n' })
        const includes = { 'p.dsl': '"team" "changed"\n' }
        type Exported = { model: { people: { properties: object }[] } }
        const original = exportModel(source, includes) as Exported
        const saved = exportModel(serializeRoot(loaded.workspace), includes) as Exported
        expect(saved.model.people[0].properties).toEqual(original.model.people[0].properties)
        expect(saved.model.people[0].properties).toMatchObject({ team: rootLast ? 'same' : 'changed' })
    })

    it('keeps edited included properties when converting JSON to DSL', async () => {
        const source = 'workspace {\nmodel {\nu = person "U" {\nproperties {\n!include p.dsl\n}\n}\n}\nviews {\n}\n}'
        const includes = { 'p.dsl': '"team" "original"\n' }
        const loaded = await loadWorkspaceDocument({ content: source, readInclude: async () => includes['p.dsl'] })
        loaded.workspace.model.people[0].properties.team = 'edited'
        const saved = serializeDSL(JSON.parse(JSON.stringify(loaded.workspace)))
        type Exported = { model: { people: { properties: object }[] } }
        expect((exportModel(saved, includes) as Exported).model.people[0].properties).toMatchObject({ team: 'edited' })
    })

    it('keeps nested property includes in their own files during full serialization', async () => {
        const source = 'workspace {\nmodel {\nu = person "U" {\nproperties {\n!include outer.dsl\n"team" "root"\n}\n}\n}\nviews {\n}\n}'
        const includes: Record<string, string> = { 'outer.dsl': '!include inner.dsl\n', 'inner.dsl': '"team" "inner"\n' }
        const loaded = await loadWorkspaceDocument({ content: source, readInclude: async p => includes[p] ?? null })
        const saved = serializeDSL(loaded.workspace)
        expect(saved).not.toContain('!include inner.dsl')
        expect(saved).not.toContain('"team" "inner"')
        type Exported = { model: { people: { properties: object }[] } }
        expect((exportModel(saved, includes) as Exported).model.people[0].properties).toMatchObject({ team: 'root' })
    })

    it('keeps full-serialization edits to writable model properties', async () => {
        const source = 'workspace {\nmodel {\n!include defaults.dsl\n}\nviews {\n}\n}'
        const includes = { 'defaults.dsl': 'properties {\n"team" "original"\n}\n' }
        const loaded = await loadWorkspaceDocument({ content: source, readInclude: async () => includes['defaults.dsl'] })
        loaded.workspace.model.properties!.team = 'edited'
        const saved = serializeDSL(loaded.workspace)
        expect((exportModel(saved, includes) as { model: { properties: object } }).model.properties).toMatchObject({ team: 'edited' })
    })

    it('keeps a canvas location override after a read-only property include', async () => {
        const source = 'workspace {\nmodel {\nu = person "U" {\nproperties {\n!include props.dsl\n}\n}\n}\nviews {\n}\n}'
        const includes = { 'props.dsl': '"c4hero.location" "External"\n' }
        const loaded = await loadWorkspaceDocument({ content: source, readInclude: async () => includes['props.dsl'] })
        loaded.workspace.model.people[0].location = 'Internal'
        const saved = serializeRoot(loaded.workspace)
        type Exported = { model: { people: { properties: object }[] } }
        expect((exportModel(saved, includes) as Exported).model.people[0].properties).toMatchObject({ 'c4hero.location': 'Internal' })
    })

    const templates: [string, () => Workspace][] = [
        ['bigBank', createBigBankSample],
        ['microservices', createMicroservicesTemplate],
        ['monolith', createMonolithTemplate],
        ['eventDriven', createEventDrivenTemplate],
    ]

    it.each(templates)('%s template serializes to DSL Structurizr accepts', (_name, make) => {
        expect(validate(serializeDSL(make()))).toBeNull()
    })

    // #232: a view key c4hero lexes as a keyword (`deployment`, `component`)
    // was read as "no key", so the header ended early and its leftover words
    // started a second view scoped to the description string — a save the
    // real parser rejected outright. `expected` is what the real parser
    // builds from each source, compared by name: element ids follow
    // declaration order, which a save may change.
    describe('a view keyed with a word c4hero lexes as a keyword (#232)', () => {
        type ExportedElement = {
            id: string
            name?: string
            containerId?: string
            containers?: ExportedElement[]
            children?: ExportedElement[]
            containerInstances?: ExportedElement[]
        }
        type ExportedView = { key: string; description?: string; elements?: { id: string }[] }
        type NamedView = { kind: string; key: string; description?: string; elements: string[] }

        /** Every view the real parser built, its elements named rather than numbered. */
        const viewsOf = (exported: Record<string, unknown>): NamedView[] => {
            const model = exported.model as { people?: ExportedElement[]; softwareSystems?: ExportedElement[]; deploymentNodes?: ExportedElement[] }
            const byId = new Map<string, ExportedElement>()
            const walk = (elements: ExportedElement[] | undefined): void => {
                for (const e of elements ?? []) {
                    byId.set(e.id, e)
                    walk(e.containers)
                    walk(e.children)
                    walk(e.containerInstances)
                }
            }
            walk(model.people)
            walk(model.softwareSystems)
            walk(model.deploymentNodes)
            const nameOf = (id: string): string => {
                const e = byId.get(id)
                return e?.name ?? `instance of ${byId.get(e?.containerId ?? '')?.name}`
            }
            const views = exported.views as Record<string, ExportedView[] | undefined>
            return ['systemLandscapeViews', 'systemContextViews', 'containerViews', 'componentViews', 'dynamicViews', 'deploymentViews']
                .flatMap(kind => (views[kind] ?? []).map(v => ({
                    kind, key: v.key, description: v.description, elements: (v.elements ?? []).map(e => nameOf(e.id)).sort(),
                })))
        }

        it.each([
            ['deployment', `workspace "Keyword as view key" {
    model {
        a = softwareSystem "System A" {
            web = container "Web"
        }
        deploymentEnvironment "Production" {
            deploymentNode "Server" {
                containerInstance web
            }
        }
    }
    views {
        deployment * "Production" deployment "Where it all runs" {
            include *
            autolayout lr
        }
    }
}
`, { kind: 'deploymentViews', key: 'deployment', description: 'Where it all runs', elements: ['Server', 'instance of Web'] }],
            ['component', `workspace "Keyword as view key 2" {
    model {
        a = softwareSystem "System A" {
            web = container "Web"
        }
    }
    views {
        container a component "Containers of A" {
            include *
            autolayout lr
        }
    }
}
`, { kind: 'containerViews', key: 'component', description: 'Containers of A', elements: ['Web'] }],
            // A quoted scope too: read as the key, it left the body on an
            // unscoped view, whose step to a container Structurizr rejects.
            ['dynamic', `workspace "Keyword as view key 3" {
    model {
        u = person "User"
        a = softwareSystem "System A" {
            web = container "Web"
        }
        u -> web "Uses"
    }
    views {
        dynamic "a" dynamic "Flow" {
            u -> web "Signs in"
            autolayout lr
        }
    }
}
`, { kind: 'dynamicViews', key: 'dynamic', description: 'Flow', elements: ['User', 'Web'] }],
        ])('saves a view keyed %s as the one view Structurizr built from the source', (_key, source, expected) => {
            const { workspace, errors } = parseDSL(source)
            expect(errors).toEqual([])
            const saved = serializeDSL(workspace)
            expect(viewsOf(exportModel(saved))).toEqual([expected])
        }, 30_000) // two JVM starts: near the 5 s default on a loaded runner
    })

    function icePanelWorkspace(): Workspace {
        const source = readFileSync(join(process.cwd(), 'src/lib/dsl/__fixtures__/hierarchical-landscape.dsl'), 'utf8')
        const { workspace, errors } = parseDSL(source)
        expect(errors).toEqual([])
        return workspace
    }

    it('the IcePanel landscape model re-serializes to DSL Structurizr accepts', () => {
        // Views included. The source file's own systemContext view key
        // contains a space ("Label 602"), which Structurizr rejects at line
        // 814 of the fixture itself — c4hero normalizes it on the way in
        // (TEA-166), so the round-trip is valid where the source was not.
        expect(validate(serializeDSL(icePanelWorkspace()))).toBeNull()
    })

    it('fixes the IcePanel fixture\'s invalid view key rather than reproducing it', () => {
        // The source is non-conformant on its own; the round-trip is not.
        const source = readFileSync(join(process.cwd(), 'src/lib/dsl/__fixtures__/hierarchical-landscape.dsl'), 'utf8')
        expect(validate(source)).toContain('View keys can only contain')

        const ws = icePanelWorkspace()
        expect(ws.views.systemContextViews.map(v => v.key)).toContain('Label-602')
        expect(validateForStructurizr(ws)).toEqual([])
    })

    describe('include * survives a save (#230)', () => {
        interface ExportedElement {
            id: string
            name?: string
            containerId?: string
            softwareSystemId?: string
            containers?: ExportedElement[]
            components?: ExportedElement[]
            children?: ExportedElement[]
            containerInstances?: ExportedElement[]
            softwareSystemInstances?: ExportedElement[]
            infrastructureNodes?: ExportedElement[]
        }

        /** What the real parser draws in view `key`: its element names, sorted
         *  (an instance has no name of its own, so it reads as `<name> instance`),
         *  and how many relationships it shows. */
        function exportedView(exported: Record<string, unknown>, key: string): { elements: string[]; relationships: number } {
            const m = exported.model as { people?: ExportedElement[]; softwareSystems?: ExportedElement[]; deploymentNodes?: ExportedElement[] }
            const byId = new Map<string, ExportedElement>()
            const walk = (elements: ExportedElement[] | undefined): void => {
                for (const e of elements ?? []) {
                    byId.set(e.id, e)
                    for (const children of [e.containers, e.components, e.children, e.containerInstances, e.softwareSystemInstances, e.infrastructureNodes]) walk(children)
                }
            }
            walk(m.people)
            walk(m.softwareSystems)
            walk(m.deploymentNodes)
            const nameOf = (id: string): string => {
                const e = byId.get(id)
                const instanceOf = e?.containerId ?? e?.softwareSystemId
                return instanceOf ? `${byId.get(instanceOf)?.name} instance` : e?.name ?? id
            }
            const view = Object.values(exported.views as Record<string, unknown>)
                .flatMap(v => (Array.isArray(v) ? v as { key: string; elements?: { id: string }[]; relationships?: unknown[] }[] : []))
                .find(v => v.key === key)
            expect(view).toBeDefined()
            return { elements: (view?.elements ?? []).map(e => nameOf(e.id)).sort(), relationships: view?.relationships?.length ?? 0 }
        }

        /** The names c4hero shows in static view `key`, sorted. */
        function shownNames(ws: Workspace, key: string): string[] {
            const names = new Map<string, string>()
            for (const p of ws.model.people) names.set(p.id, p.name)
            for (const sys of ws.model.softwareSystems) {
                names.set(sys.id, sys.name)
                for (const c of sys.containers) {
                    names.set(c.id, c.name)
                    for (const comp of c.components) names.set(comp.id, comp.name)
                }
            }
            const view = [...ws.views.systemContextViews, ...ws.views.containerViews, ...ws.views.componentViews].find(v => v.key === key)!
            return view.elements.map(e => names.get(e.id) ?? e.id).sort()
        }

        /** The trimmed include/exclude lines of the view whose header names `key`. */
        function includeLines(dsl: string, key: string): string[] {
            const lines = dsl.split('\n').map(l => l.trim())
            const start = lines.findIndex(l => l.includes(`"${key}"`) && l.endsWith('{'))
            expect(start).toBeGreaterThanOrEqual(0)
            return lines.slice(start + 1, lines.indexOf('}', start)).filter(l => /^(include|exclude) /.test(l))
        }

        // The issue's fixture: User reaches the view through a component of
        // Web, System B through one of its containers.
        const ISSUE_DSL = `workspace "Container view include *" {
    model {
        user = person "User"
        a = softwareSystem "System A" {
            web = container "Web" {
                ctrl = component "Controller"
            }
            db = container "Database"
        }
        b = softwareSystem "System B" {
            api = container "B API"
        }
        user -> ctrl "Uses"
        web -> db "Reads from"
        web -> api "Calls"
    }
    views {
        container a "ContainersA" {
            include *
            autolayout lr
        }
    }
}`

        it('the issue fixture saves as include * and Structurizr draws the same container view', () => {
            const { workspace, errors } = parseDSL(ISSUE_DSL)
            expect(errors).toEqual([])
            const saved = serializeDSL(workspace)
            expect(saved).toContain('include *')
            expect(saved).not.toContain('include api')

            const original = exportedView(exportModel(ISSUE_DSL), 'ContainersA')
            expect(original).toEqual({ elements: ['Database', 'System B', 'User', 'Web'], relationships: 3 })
            expect(exportedView(exportModel(saved), 'ContainersA')).toEqual(original)
            // …and the canvas shows what Structurizr draws.
            expect(shownNames(workspace, 'ContainersA')).toEqual(original.elements)
        }, 30_000)

        it('canvas edits to a wildcard view reach Structurizr as include/exclude lines', () => {
            const { workspace, errors } = parseDSL(ISSUE_DSL)
            expect(errors).toEqual([])
            const view = workspace.views.containerViews[0]
            // Hide Database (recorded, as removeElementsFromView does); add a
            // container to System A (shown, as addContainer does) and a person
            // with no relationships yet.
            view.elements = view.elements.filter(e => e.id !== 'db')
            view.excludedElementIds = ['db']
            workspace.model.softwareSystems[0].containers.push({
                id: 'cache', type: 'container', name: 'Cache', tags: ['Element', 'Container'], properties: {}, components: [],
            })
            workspace.model.people.push({ id: 'ops', type: 'person', name: 'Ops', tags: ['Element', 'Person'], properties: {} })
            view.elements.push({ id: 'cache' }, { id: 'ops' })

            const saved = serializeDSL(workspace)
            // The wildcard stays, and only the edits get lines of their own.
            expect(includeLines(saved, 'ContainersA')).toEqual(['include *', 'exclude db', 'include ops'])
            expect(exportedView(exportModel(saved), 'ContainersA').elements).toEqual(shownNames(workspace, 'ContainersA'))
        }, 30_000)

        it('a component shown in its container\'s place stays there once a relationship brings the container in', () => {
            const source = `workspace {
    model {
        user = person "User"
        a = softwareSystem "System A" {
            web = container "Web" {
                ctrl = component "Controller"
            }
            db = container "Database" {
                repo = component "Repo"
            }
        }
        user -> ctrl "Uses"
    }
    views {
        component web "ComponentsWeb" {
            include *
            include repo
        }
    }
}`
            const { workspace, errors } = parseDSL(source)
            expect(errors).toEqual([])
            // A relationship drawn on the canvas makes the wildcard add Database.
            workspace.model.relationships.push({ id: 'ctrlDb', sourceId: 'ctrl', destinationId: 'db', description: 'Reads from', tags: ['Relationship'], properties: {} })
            expect(shownNames(workspace, 'ComponentsWeb')).toEqual(['Controller', 'Repo', 'User'])

            const saved = serializeDSL(workspace)
            expect(includeLines(saved, 'ComponentsWeb')).toEqual(['include *', 'exclude db', 'include repo'])
            expect(exportedView(exportModel(saved), 'ComponentsWeb').elements).toEqual(shownNames(workspace, 'ComponentsWeb'))
            // Without the exclude, Structurizr keeps Database and skips Repo.
            const withoutExclude = exportedView(exportModel(saved.replace(/\n\s*exclude db/, '')), 'ComponentsWeb')
            expect(withoutExclude.elements).toEqual(['Controller', 'Database', 'User'])
        }, 30_000)

        it('author include and exclude lines next to the wildcard survive a save', () => {
            // Each line matters to Structurizr: the excludes hide what its
            // wildcard adds (System B through a container or a component; DC
            // and its Mainframe instance, another system's, in the scoped
            // deployment view, which c4hero does not show); `include api bdb`
            // before `include *` shows those containers and keeps System B out.
            const source = `workspace {
    model {
        user = person "User"
        a = softwareSystem "System A" {
            web = container "Web" {
                ctrl = component "Controller"
                svc = component "Service"
            }
            db = container "Database"
        }
        b = softwareSystem "System B" {
            api = container "B API"
            bdb = container "B DB"
        }
        ext = softwareSystem "Mainframe"
        user -> ctrl "Uses"
        web -> db "Reads from"
        ctrl -> api "Calls"
        svc -> bdb "Stores in"
        deploymentEnvironment "Live" {
            deploymentNode "AWS" {
                containerInstance web
            }
            dc = deploymentNode "DC" {
                softwareSystemInstance ext
            }
        }
    }
    views {
        systemContext a "ContextA" {
            include *
            exclude b
        }
        container a "ContainersA" {
            include api bdb
            include *
        }
        component web "ComponentsWeb" {
            include *
            exclude b
        }
        deployment a "Live" "LiveScoped" {
            include *
            exclude dc
        }
    }
}`
            const { workspace, errors } = parseDSL(source)
            expect(errors).toEqual([])
            const saved = serializeDSL(workspace)
            expect(includeLines(saved, 'ContextA')).toEqual(['include *', 'exclude b'])
            expect(includeLines(saved, 'ContainersA')).toEqual(['include api', 'include bdb', 'include *'])
            expect(includeLines(saved, 'ComponentsWeb')).toEqual(['include *', 'exclude b'])
            expect(includeLines(saved, 'LiveScoped')).toEqual(['include *', 'exclude dc'])

            const original = exportModel(source)
            const resaved = exportModel(saved)
            for (const key of ['ContextA', 'ContainersA', 'ComponentsWeb', 'LiveScoped']) {
                expect(exportedView(resaved, key)).toEqual(exportedView(original, key))
            }
            expect(exportedView(original, 'ContainersA').elements).toEqual(['B API', 'B DB', 'Database', 'User', 'Web'])
            for (const key of ['ContextA', 'ContainersA', 'ComponentsWeb']) {
                expect(shownNames(workspace, key)).toEqual(exportedView(original, key).elements)
            }
        }, 30_000)

        it('an explicit include next to the wildcard survives where implied relationships are off', () => {
            // c4hero does not model `!impliedRelationships false`, so its
            // wildcard adds User here; Structurizr's does not, and only the
            // author's own line shows User there.
            const source = ISSUE_DSL
                .replace('    model {', '    !impliedRelationships false\n    model {')
                .replace('include *\n', 'include *\n            include user\n')
            const { workspace, errors } = parseDSL(source)
            expect(errors).toEqual([])
            const saved = serializeDSL(workspace)
            expect(includeLines(saved, 'ContainersA')).toEqual(['include *', 'include user'])
            const original = exportedView(exportModel(source), 'ContainersA')
            expect(original.elements).toContain('User')
            expect(exportedView(exportModel(saved), 'ContainersA')).toEqual(original)
        }, 30_000)

        /** The arrows the real parser draws in view `key`, each as
         *  `Source -> Destination 'description'`, sorted. Implied
         *  relationships are model relationships of their own in its export. */
        function exportedArrows(exported: Record<string, unknown>, key: string): string[] {
            interface Rel { id: string; sourceId: string; destinationId: string; description?: string }
            interface El { id: string; name?: string; relationships?: Rel[]; containers?: El[]; components?: El[] }
            const m = exported.model as { people?: El[]; softwareSystems?: El[] }
            const names = new Map<string, string>()
            const rels = new Map<string, Rel>()
            const walk = (elements: El[] | undefined): void => {
                for (const e of elements ?? []) {
                    names.set(e.id, e.name ?? e.id)
                    for (const r of e.relationships ?? []) rels.set(r.id, r)
                    walk(e.containers)
                    walk(e.components)
                }
            }
            walk(m.people)
            walk(m.softwareSystems)
            const view = Object.values(exported.views as Record<string, unknown>)
                .flatMap(v => (Array.isArray(v) ? v as { key: string; relationships?: { id: string }[] }[] : []))
                .find(v => v.key === key)
            expect(view).toBeDefined()
            return (view?.relationships ?? []).map(({ id }) => rels.get(id)!)
                .map(r => `${names.get(r.sourceId)} -> ${names.get(r.destinationId)} '${r.description ?? ''}'`)
                .sort()
        }

        /** The arrows c4hero draws in static view `key`: the relationships it
         *  lists and the implied ones, as exportedArrows writes them. */
        function canvasArrows(ws: Workspace, key: string): string[] {
            const names = new Map<string, string>()
            for (const p of ws.model.people) names.set(p.id, p.name)
            for (const sys of ws.model.softwareSystems) {
                names.set(sys.id, sys.name)
                for (const c of sys.containers) {
                    names.set(c.id, c.name)
                    for (const comp of c.components) names.set(comp.id, comp.name)
                }
            }
            const view = [...ws.views.systemContextViews, ...ws.views.containerViews, ...ws.views.componentViews].find(v => v.key === key)!
            const label = (sourceId: string, destinationId: string, description?: string) =>
                `${names.get(sourceId)} -> ${names.get(destinationId)} '${description ?? ''}'`
            return [
                ...view.relationships.map(r => ws.model.relationships.find(m => m.id === r.id)!)
                    .map(r => label(r.sourceId, r.destinationId, r.description)),
                ...wildcardImpliedRelationships(ws.model, view)
                    .map(r => label(r.sourceId, r.destinationId, r.relationship.description)),
            ].sort()
        }

        // Relationship excludes next to `include *`: each hides implied
        // relationships too, `*` matches any element and each end matches
        // exactly. The component views include their own scope, which
        // Structurizr ignores.
        const EXCLUDES_DSL = `workspace {
    model {
        user = person "User"
        a = softwareSystem "System A" {
            web = container "Web" {
                ctrl = component "Controller"
                svc = component "Service"
            }
            db = container "Database"
        }
        b = softwareSystem "System B" {
            api = container "B API"
        }
        user -> ctrl "Uses"
        svc -> db "Service reads"
        web -> db "Web reads"
        web -> api "Calls"
        user -> b "Direct"
    }
    views {
        systemContext a "XAll" {
            include *
            exclude "* -> *"
        }
        container a "CAll" {
            include *
            exclude "* -> *"
        }
        systemContext a "XUser" {
            include *
            exclude "user -> *"
        }
        systemContext a "XAB" {
            include *
            exclude "a -> b"
        }
        systemContext a "XUserCtrl" {
            include *
            exclude "user -> ctrl"
        }
        container a "CWebB" {
            include *
            exclude "web -> b"
        }
        container a "CStarB" {
            include *
            exclude "* -> b"
        }
        container a "CWebDb" {
            include *
            exclude "web -> db"
        }
        container a "CUserWeb" {
            include *
            exclude "user -> web"
        }
        container a "CAB" {
            include *
            exclude "a -> b"
        }
        systemContext a "Listed" {
            include user a b
            exclude "* -> *"
        }
        component web "CompSystem" {
            include *
            include a
        }
        component web "CompContainer" {
            include web
            include *
        }
    }
}`
        const EXCLUDE_KEYS = ['XAll', 'CAll', 'XUser', 'XAB', 'XUserCtrl', 'CWebB', 'CStarB', 'CWebDb', 'CUserWeb', 'CAB', 'Listed', 'CompSystem', 'CompContainer']

        it('relationship excludes hide implied arrows as Structurizr does, and are saved as written', () => {
            const { workspace, errors } = parseDSL(EXCLUDES_DSL)
            expect(errors).toEqual([])
            const original = exportModel(EXCLUDES_DSL)
            const resaved = exportModel(serializeDSL(workspace))
            for (const key of EXCLUDE_KEYS) {
                expect([key, canvasArrows(workspace, key)]).toEqual([key, exportedArrows(original, key)])
                expect([key, exportedArrows(resaved, key)]).toEqual([key, exportedArrows(original, key)])
            }
            expect(exportedArrows(original, 'CAll')).toEqual([])
            for (const key of ['CompSystem', 'CompContainer']) {
                expect(shownNames(workspace, key)).toEqual(exportedView(original, key).elements)
            }
        }, 60_000)

        it('canvas edits next to a * -> * line reach Structurizr as the canvas shows them', () => {
            const store = useWorkspaceStore.getState
            store().loadWorkspace(parseDSL(EXCLUDES_DSL).workspace)
            const id = (description: string) => store().workspace!.model.relationships.find(r => r.description === description)!.id
            // A relationship drawn on the canvas stays hidden, as the line
            // hides it; one restored to the view replaces the line with one
            // per arrow it still hides.
            store().addRelationship('user', 'db', 'Queries')
            store().restoreRelationshipToView('CAll', id('Web reads'))
            const ws = store().workspace!
            expect(canvasArrows(ws, 'CAll')).toEqual(["Web -> Database 'Service reads'", "Web -> Database 'Web reads'"])
            const saved = exportModel(serializeDSL(ws))
            for (const key of EXCLUDE_KEYS) {
                expect([key, exportedArrows(saved, key)]).toEqual([key, canvasArrows(ws, key)])
            }
            store().closeWorkspace()
        }, 60_000)

        it('a deployment view wildcard keeps its elements and relationships through a save', () => {
            // Only a relationship between deployment elements: whether
            // Structurizr derives instance relationships from container
            // relationships depends on where a save writes those (#231).
            const source = `workspace {
    model {
        sys = softwareSystem "Sys" {
            web = container "Web"
            db = container "DB"
        }
        ext = softwareSystem "Mainframe"
        deploymentEnvironment "Live" {
            deploymentNode "AWS" {
                lb = infrastructureNode "Load Balancer"
                deploymentNode "Web Server" {
                    liveWeb = containerInstance web
                }
                deploymentNode "DB Server" {
                    containerInstance db
                }
            }
            deploymentNode "DC" {
                softwareSystemInstance ext
            }
            lb -> liveWeb "Forwards to"
        }
    }
    views {
        deployment sys "Live" "LiveScoped" {
            include *
        }
        deployment * "Live" "LiveAll" {
            include *
        }
    }
}`
            const { workspace, errors } = parseDSL(source)
            expect(errors).toEqual([])
            const saved = serializeDSL(workspace)
            expect(saved).not.toMatch(/include p\d/)

            const original = exportModel(source)
            const resaved = exportModel(saved)
            for (const key of ['LiveScoped', 'LiveAll']) {
                expect(exportedView(resaved, key)).toEqual(exportedView(original, key))
            }
            expect(exportedView(original, 'LiveAll').relationships).toBe(1)
        }, 30_000)
    })

    // Deployment + dynamic views: the grammar shapes that broke the first
    // implementation attempt (PR #105), each validated against the real
    // parser rather than against our own round-trip alone.
    describe('deployment and dynamic views', () => {
        const DEPLOYMENT_DSL = `
workspace "Deploy" {
  model {
    sys = softwareSystem "Sys" {
      web = container "Web"
      db = container "DB"
      web -> db "Reads" "JDBC"
    }
    ext = softwareSystem "Mainframe"
    web -> ext "Uses"

    deploymentEnvironment "Live" {
      deploymentNode "AWS" "" "Amazon Web Services" {
        deploymentNode "us-east-1" {
          lb = infrastructureNode "Load Balancer" "Routes traffic" "ELB"
          deploymentNode "Web Server" "" "Ubuntu" "" 4 {
            liveWeb = containerInstance web
          }
          deploymentNode "DB Server" "" "Ubuntu" {
            liveDb = containerInstance db
          }
        }
      }
      deploymentNode "DC" {
        liveExt = softwareSystemInstance ext
      }
      lb -> liveWeb "Forwards to" "HTTPS"
    }
  }
  views {
    deployment sys "Live" "LiveScoped" {
      include *
      autoLayout lr
    }
    deployment * "Live" "LiveAll" {
      include *
    }
  }
}
`
        const DYNAMIC_DSL = `
workspace "Dynamics" {
  model {
    user = person "User"
    sys = softwareSystem "Sys" {
      spa = container "SPA"
      api = container "API"
      db = container "DB"
      spa -> api "Submits order"
      api -> db "Persists order"
    }
    user -> spa "Uses"
    user -> sys "Uses the system"
  }
  views {
    dynamic sys "Checkout" {
      user -> spa "Opens checkout"
      spa -> api "Submits order"
      api -> db "Persists order"
      api -> spa "Returns confirmation"
      spa -> api "Submits order"
    }
  }
}
`

        it('the dynamic fixture itself is valid upstream', () => {
            expect(validate(DYNAMIC_DSL)).toBeNull()
        })

        it('a parsed dynamic workspace re-serializes to DSL Structurizr accepts', () => {
            const { workspace, errors } = parseDSL(DYNAMIC_DSL)
            expect(errors).toEqual([])
            expect(validate(serializeDSL(workspace))).toBeNull()
        })

        it('the positional instances argument survives to the real parser', () => {
            // PR #105 never consumed the 5th positional argument, silently
            // re-parenting children. Compare what the real parser stores for
            // our re-serialization against the original.
            const { workspace, errors } = parseDSL(DEPLOYMENT_DSL)
            expect(errors).toEqual([])
            type ExportedNode = {
                name: string
                instances?: string | number
                children?: ExportedNode[]
                containerInstances?: unknown[]
                infrastructureNodes?: unknown[]
            }
            const nodesOf = (model: Record<string, unknown>): ExportedNode[] => {
                const m = model.model as { deploymentNodes?: ExportedNode[] } | undefined
                return m?.deploymentNodes ?? []
            }
            const flatten = (nodes: ExportedNode[]): ExportedNode[] =>
                nodes.flatMap(n => [n, ...flatten(n.children ?? [])])

            const theirs = flatten(nodesOf(exportModel(DEPLOYMENT_DSL)))
            const ours = flatten(nodesOf(exportModel(serializeDSL(workspace))))

            const summarize = (nodes: ExportedNode[]) => nodes
                .map(n => ({
                    name: n.name,
                    instances: String(n.instances ?? '1'),
                    containerInstances: (n.containerInstances ?? []).length,
                    infrastructureNodes: (n.infrastructureNodes ?? []).length,
                }))
                .sort((a, b) => a.name.localeCompare(b.name))
            expect(summarize(ours)).toEqual(summarize(theirs))
            expect(summarize(theirs).find(n => n.name === 'Web Server')?.instances).toBe('4')
        })

        it('dynamic steps keep order, repeats, and the response step through re-serialization', () => {
            const { workspace, errors } = parseDSL(DYNAMIC_DSL)
            expect(errors).toEqual([])
            const reparsed = parseDSL(serializeDSL(workspace))
            expect(reparsed.errors).toEqual([])
            const view = reparsed.workspace.views.dynamicViews[0]
            expect(view.relationships.map(s => s.order)).toEqual(['1', '2', '3', '4', '5'])
            // Step 4 is the response; step 5 repeats step 2's relationship.
            expect(view.relationships[3].response).toBe(true)
            expect(view.relationships[4].id).toBe(view.relationships[1].id)
        })

        it('store-authored deployment topology serializes to DSL Structurizr accepts', async () => {
            const { useWorkspaceStore } = await import('@/store/workspace')
            const { workspace, errors } = parseDSL(DEPLOYMENT_DSL)
            expect(errors).toEqual([])
            useWorkspaceStore.getState().loadWorkspace(workspace)
            const store = useWorkspaceStore.getState()
            const ws = () => useWorkspaceStore.getState().workspace!

            const env = ws().model.deploymentEnvironments![0]
            const host = env.deploymentNodes[0]
            const podId = store.addDeploymentNode(env.name, host.id)
            expect(podId).not.toBe('')
            store.renameDeploymentElement(env.name, podId, 'Pod')
            const infraId = store.addInfrastructureNode(env.name, podId)
            const container = ws().model.softwareSystems.flatMap(s => s.containers)[0]
            const instId = store.addContainerInstance(env.name, podId, container.id)
            // Explicit relationship between deployment elements — the
            // serializer must emit it AFTER the environment block so the
            // identifiers exist when the single-pass parser reads it.
            store.addRelationship(infraId, instId, 'routes to')

            expect(validate(serializeDSL(ws()))).toBeNull()
        })

        // Structurizr copies an element relationship onto the instances
        // created after it, so a save that wrote `web -> db` below the
        // deploymentEnvironment left the deployment view without it (#231).
        const ISSUE_231_DSL = `
workspace "Deployment relationships" {
  model {
    a = softwareSystem "System A" {
      web = container "Web"
      db = container "Database"
    }
    web -> db "Reads from"

    deploymentEnvironment "Production" {
      deploymentNode "Server" {
        containerInstance web
        containerInstance db
      }
    }
  }
  views {
    deployment * "Production" "Prod" {
      include *
      autolayout lr
    }
  }
}
`
        // The environment in its own file. `ops` and `web -> api` stay after
        // the include: one is declared there, and the other would imply
        // `a -> b "Calls"` before the explicit one, which is then rejected.
        const ISSUE_231_ROOT = `
workspace "Deployment relationships" {
  model {
    a = softwareSystem "System A" {
      web = container "Web"
      db = container "Database"
    }
    b = softwareSystem "System B" {
      api = container "API"
    }
    web -> db "Reads from"
    !include live.dsl
    ops -> web "Operates"
    web -> api "Calls"
  }
  views {
    deployment * "Live" "Live" {
      include *
    }
  }
}
`
        const ISSUE_231_INCLUDES = {
            'live.dsl': `ops = person "Ops"
deploymentEnvironment "Live" {
  deploymentNode "Server" {
    containerInstance web
    containerInstance db
    containerInstance api
  }
}
a -> b "Calls"
`,
        }
        /** A deployment view's relationships as `source -> destination: description`. */
        const deploymentViewRelationships = (exported: Record<string, unknown>, key: string): string[] => {
            type Item = { id?: string; name?: string; containerId?: string; softwareSystemId?: string
                sourceId?: string; destinationId?: string; description?: string }
            const byId = new Map<string, Item>()
            const walk = (value: unknown): void => {
                if (Array.isArray(value)) value.forEach(walk)
                else if (typeof value === 'object' && value !== null) {
                    const item = value as Item
                    if (item.id !== undefined) byId.set(item.id, item)
                    Object.values(value).forEach(walk)
                }
            }
            walk(exported.model)
            // An instance is named after its container or software system.
            const name = (id: string | undefined): string | undefined => {
                const item = id === undefined ? undefined : byId.get(id)
                return item?.name ?? (item && name(item.containerId ?? item.softwareSystemId))
            }
            type View = { key: string; relationships?: { id: string }[] }
            const view = (exported.views as { deploymentViews?: View[] }).deploymentViews?.find(v => v.key === key)
            return (view?.relationships ?? []).map(({ id }) => byId.get(id))
                .map(rel => `${name(rel?.sourceId)} -> ${name(rel?.destinationId)}: ${rel?.description}`)
                .sort()
        }
        it.each<[string, string, Record<string, string>, string, string[]]>([
            ['the issue fixture', ISSUE_231_DSL, {}, 'Prod', ['Web -> Database: Reads from']],
            ['the deployment fixture', DEPLOYMENT_DSL, {}, 'LiveAll', [
                'Load Balancer -> Web: Forwards to', 'Web -> DB: Reads', 'Web -> Mainframe: Uses',
            ]],
            ['an environment in an included file', ISSUE_231_ROOT, ISSUE_231_INCLUDES, 'Live', ['Web -> Database: Reads from']],
        ])('a save keeps the relationships of a deployment view (%s, #231)', async (_name, dsl, includes, key, expected) => {
            const { workspace, errors } = await loadWorkspaceDocument({ content: dsl, readInclude: async path => includes[path] ?? null })
            expect(errors).toEqual([])
            const savedIncludes = Object.fromEntries(planIncludedWrites(workspace).map(write => [write.path, write.content]))
            expect(deploymentViewRelationships(exportModel(dsl, includes), key)).toEqual(expected)
            expect(deploymentViewRelationships(exportModel(serializeRoot(workspace), savedIncludes), key)).toEqual(expected)
        }, 30_000) // two CLI runs per case

        it('parallel-sequence numbering matches the real parser, before and after re-serialization', () => {
            const PARALLEL_DSL = `
workspace "Parallel" {
  model {
    a = softwareSystem "A"
    b = softwareSystem "B"
    c = softwareSystem "C"
    d = softwareSystem "D"
    e = softwareSystem "E"
    a -> b "one"
    b -> c "two"
    c -> d "chain"
    b -> d "alt"
    d -> e "tail"
    e -> a "home"
  }
  views {
    dynamic * "Flow" {
      a -> b
      {
        b -> c
        c -> d
      }
      {
        b -> d
      }
      d -> e
      e -> a
    }
  }
}
`
            const ordersOf = (exported: Record<string, unknown>): string[] => {
                const views = exported.views as {
                    dynamicViews?: { relationships?: { order?: string }[] }[]
                } | undefined
                return (views?.dynamicViews?.[0]?.relationships ?? [])
                    .map(r => String(r.order))
                    .sort()
            }

            const theirs = ordersOf(exportModel(PARALLEL_DSL))
            // Branches clone the counter from the group's base and revert it;
            // sequential steps after the groups renumber from that base too.
            expect(theirs).toEqual(['1', '2', '2', '2', '3', '3'])

            // Our parser assigns the same orders...
            const { workspace, errors } = parseDSL(PARALLEL_DSL)
            expect(errors).toEqual([])
            expect(workspace.views.dynamicViews[0].relationships.map(s => s.order).sort()).toEqual(theirs)

            // ...and our serialization reproduces them under the REAL parser
            // (which requires the brace groups to survive re-emission).
            expect(ordersOf(exportModel(serializeDSL(workspace)))).toEqual(theirs)
        })

        it('nested parallel-sequence blocks and consecutive parallel groups match the real Structurizr CLI', () => {
            const NESTED_PARALLEL_DSL = `
workspace "NestedParallel" {
  model {
    a = softwareSystem "A"
    b = softwareSystem "B"
    c = softwareSystem "C"
    d = softwareSystem "D"
    e = softwareSystem "E"
    a -> b "start"
    b -> c "branch-1"
    c -> d "inner-1"
    c -> e "inner-2"
    b -> e "branch-2"
    d -> e "finish"
  }
  views {
    dynamic * "NestedFlow" {
      a -> b "1"
      {
        b -> c "2a"
        {
          c -> d "3a"
        }
        c -> e "3b"
      }
      b -> e "2b"
      d -> e "3c"
    }
  }
}
`
            const ordersOf = (exported: Record<string, unknown>): string[] => {
                const views = exported.views as {
                    dynamicViews?: { relationships?: { order?: string }[] }[]
                } | undefined
                return (views?.dynamicViews?.[0]?.relationships ?? [])
                    .map(r => String(r.order))
                    .sort()
            }

            const theirs = ordersOf(exportModel(NESTED_PARALLEL_DSL))
            expect(theirs).toEqual(['1', '2', '2', '3', '3', '3'])

            const { workspace, errors } = parseDSL(NESTED_PARALLEL_DSL)
            expect(errors).toEqual([])
            expect(workspace.views.dynamicViews[0].relationships.map(s => s.order).sort()).toEqual(theirs)

            const serialized = serializeDSL(workspace)
            expect(validate(serialized)).toBeNull()
            expect(ordersOf(exportModel(serialized))).toEqual(theirs)
        })
    })

    it('nested model, container and component groups serialize to DSL Structurizr accepts', () => {
        const { workspace, errors } = parseDSL(`
workspace "Grouped" {
  model {
    properties {
      "structurizr.groupSeparator" "/"
    }
    group "Zone" {
      group "Team" {
        sys = softwareSystem "System" {
          group "Applications" {
            web = container "Web" {
              group "Layers" {
                ui = component "UI"
                api = component "API"
              }
            }
          }
        }
      }
    }
  }
  views {}
}
`)
        expect(errors).toEqual([])
        expect(validate(serializeDSL(workspace))).toBeNull()
    })

    // #233: c4hero labels a view by its header's positional description, and
    // used to save that label as a `title` — which Structurizr then rendered
    // in place of its own default title.
    it('saves a view header description without turning it into a title', () => {
        const dsl = `
workspace "View description" {
  model {
    user = person "User"
    a = softwareSystem "System A" {
      web = container "Web" {
        ui = component "UI"
      }
      api = container "API"
      web -> api "Calls"
    }
    user -> a "Uses"
    deploymentEnvironment "Live" {
      deploymentNode "Server" {
        containerInstance web
      }
    }
  }
  views {
    systemLandscape "land" "Everything" {
      include *
    }
    systemContext a "ctx" "Context description" {
      title "Explicit title"
      include *
    }
    container a "ContainersA" "The containers inside System A" {
      include *
    }
    container a "renamed" "Renamed in c4hero" {
      include *
    }
    component web "comp" "Header string" {
      description "Body description"
      include *
    }
    component api "blanked" "Header string" {
      description ""
      include *
    }
    dynamic a "dyn" "Dynamic description" {
      web -> api "Calls"
    }
    deployment a "Live" "dep" "Deployment description" {
      include *
    }
  }
}
`
        type ExportedView = { key: string; title?: string; description?: string }
        const headings = (exported: Record<string, unknown>) => {
            const views = exported.views as Record<string, ExportedView[] | undefined>
            return ['systemLandscapeViews', 'systemContextViews', 'containerViews', 'componentViews', 'dynamicViews', 'deploymentViews']
                .flatMap(kind => views[kind] ?? [])
                .map(({ key, title, description }) => ({ key, title, description }))
        }
        const containerView = (exported: Record<string, unknown>, key: string) => {
            const view = (exported.views as { containerViews: ExportedView[] }).containerViews.find(v => v.key === key)
            return { title: view?.title, description: view?.description }
        }

        const { workspace, errors } = parseDSL(dsl)
        expect(errors).toEqual([])
        // A name the user gives a view is a real title (what renameView does).
        const renamed = workspace.views.containerViews.find(v => v.key === 'renamed')!
        renamed.title = 'Containers'
        renamed.autoTitle = undefined

        const theirs = exportModel(dsl)
        const saved = exportModel(serializeDSL(workspace))
        expect(containerView(theirs, 'ContainersA').title).toBeUndefined()
        expect(containerView(theirs, 'ContainersA').description).toBe('The containers inside System A')
        expect(containerView(saved, 'ContainersA')).toEqual(containerView(theirs, 'ContainersA'))
        expect(containerView(saved, 'renamed')).toEqual({ title: 'Containers', description: 'Renamed in c4hero' })
        // Every view type, the explicit title and the body descriptions too.
        expect(headings(saved)).toEqual(headings(theirs).map(v => v.key === 'renamed' ? { ...v, title: 'Containers' } : v))
    }, 30_000) // two JVM starts: near the 5 s default on a loaded runner

    // Validation is not enough: "X:\\" validates fine and stores a corrupted
    // value. These assert what the real parser actually built.
    describe('value fidelity', () => {
        // Every test reads the same export; one CLI (JVM) run instead of ten.
        let memo: Record<string, unknown> | undefined
        function hostileModel(): Record<string, unknown> {
            memo ??= exportModel(serializeDSL(hostileWorkspace()))
            return memo
        }
        it('preserves hostile container strings exactly, modulo unrepresentable backslashes', () => {
            const model = hostileModel()
            expect(containerNames(model)).toEqual([
                // Trailing backslash is unrepresentable in Structurizr DSL and is dropped.
                'Shared Folder X:',
                'Say "hi"',
                'two\nlines',
                // Backslash-before-quote IS representable and survives byte-exact.
                'see "manual\\"',
            ])
        })

        it('keeps an interior backslash single, not doubled', () => {
            const model = hostileModel()
            const m = model.model as { softwareSystems: { containers: { name: string; technology?: string }[] }[] }
            const quoted = m.softwareSystems[0].containers.find(c => c.name === 'Say "hi"')
            expect(quoted?.technology).toBe('C:\\Program Files')
        })

        it('stores backslash-before-quote byte-exactly', () => {
            const model = hostileModel()
            const m = model.model as { softwareSystems: { containers: { name: string; technology?: string }[] }[] }
            const bsq = m.softwareSystems[0].containers.find(c => c.name === 'see "manual\\"')
            expect(bsq).toBeDefined()
            expect(bsq?.technology).toBe('a\\"b')
        })

        it('carries externality as the External tag', () => {
            const model = hostileModel()
            expect(systemNamed(model, 'Example System')?.tags).toContain('External')
        })

        it('carries owner as a property the real parser can read', () => {
            const model = hostileModel()
            expect(systemNamed(model, 'Example System')?.properties?.owner).toBe('Platform Team')
        })

        it('does not split a tag containing a comma into two tags', () => {
            const model = hostileModel()
            const tags = (systemNamed(model, 'Example System')?.tags ?? '').split(',')
            expect(tags).not.toContain('has')
            expect(tags).not.toContain('comma')
        })

        it('carries element status as a property the real parser can read', () => {
            const model = hostileModel()
            expect(systemNamed(model, 'Example System')?.properties?.['c4hero.status']).toBe('Live')
        })

        it('preserves relationship description, technology and url exactly', () => {
            const model = hostileModel()
            const [rel] = allRelationships(model)
            expect(rel).toBeDefined()
            expect(rel.description).toBe('Reads the "daily"\nreport')
            expect(rel.technology).toBe('SMB 3.0')
            expect(rel.url).toBe('https://example.com/share')
        })

        it('carries lineStyle and interactionStyle as properties, next to user properties', () => {
            const model = hostileModel()
            const [rel] = allRelationships(model)
            expect(rel?.properties?.['c4hero.lineStyle']).toBe('Orthogonal')
            expect(rel?.properties?.['c4hero.interactionStyle']).toBe('Asynchronous')
            expect(rel?.properties?.['sync.source']).toBe('ldap')
        })

        it('does not split a relationship tag containing a comma into two tags', () => {
            const model = hostileModel()
            const tags = (allRelationships(model)[0]?.tags ?? '').split(',')
            expect(tags).not.toContain('nightly')
            expect(tags).not.toContain('batch')
            expect(tags).toContain('nightlybatch')
        })
    })
})

// A suite that silently skips is indistinguishable from a suite that passes —
// which is the same false-confidence failure this whole file exists to prevent.
// The CI job sets STRUCTURIZR_CONFORMANCE=1, so a broken CLI download turns
// into a red build instead of a green skip.
// ─── Generated corpus (TEA-63) ─────────────────────────────────────────
//
// The fixtures above are a handful of hand-picked shapes. This runs a seeded
// generator over many workspaces full of hostile strings, tags, groups,
// views and styles, and asks the real parser two questions: does it accept
// what c4hero wrote, and did it store the values c4hero meant? A failure
// names the seed, so `generateWorkspace(seed)` reproduces it exactly.
//
// Each case is one JVM start, so the count is capped; raise
// CONFORMANCE_SEEDS locally to sweep further.
describe.skipIf(!CLI_AVAILABLE)('Structurizr conformance: generated corpus', () => {
    const allSeeds = Array.from({ length: Number(process.env.CONFORMANCE_SEEDS ?? 24) }, (_, i) => i + 1)
    const fidelitySeeds = allSeeds.slice(0, Number(process.env.CONFORMANCE_FIDELITY_SEEDS ?? 8))
    // The fidelity cases below export the same DSL, and exportModel throws if
    // the CLI rejects it, so those seeds are already checked for acceptance.
    const validateSeeds = allSeeds.slice(fidelitySeeds.length)

    it.each(validateSeeds)('seed %i serializes to DSL Structurizr accepts', (seed) => {
        const dsl = serializeDSL(generateWorkspace(seed))
        expect(validate(dsl), `seed ${seed}:\n${dsl}`).toBeNull()
    })

    /** Names the real parser stored for people, systems, containers and components. */
    function storedNames(model: Record<string, unknown>): Record<string, string[]> {
        const m = model.model as {
            people?: { name: string }[]
            softwareSystems?: { name: string; containers?: { name: string; components?: { name: string }[] }[] }[]
        } | undefined
        const systems = m?.softwareSystems ?? []
        return {
            person: (m?.people ?? []).map(p => p.name).sort(),
            softwareSystem: systems.map(s => s.name).sort(),
            container: systems.flatMap(s => (s.containers ?? []).map(c => c.name)).sort(),
            component: systems.flatMap(s => (s.containers ?? []).flatMap(c => (c.components ?? []).map(x => x.name))).sort(),
        }
    }

    /** What c4hero meant, after the documented unrepresentable-backslash rule. */
    function intendedNames(ws: Workspace): Record<string, string[]> {
        return {
            person: ws.model.people.map(p => representable(p.name)).sort(),
            softwareSystem: ws.model.softwareSystems.map(s => representable(s.name)).sort(),
            container: ws.model.softwareSystems.flatMap(s => s.containers.map(c => representable(c.name))).sort(),
            component: ws.model.softwareSystems.flatMap(s => s.containers.flatMap(c => c.components.map(x => representable(x.name)))).sort(),
        }
    }

    /** Relationships the real parser stored, from every nesting level, minus
     *  the ones it *implied* between ancestors (those carry linkedRelationshipId). */
    function authoredRelationships(model: Record<string, unknown>): ExportedRelationship[] {
        type Rel = ExportedRelationship & { linkedRelationshipId?: string }
        type El = { relationships?: Rel[]; containers?: El[]; components?: El[] }
        const m = model.model as { people?: El[]; softwareSystems?: El[] } | undefined
        const out: Rel[] = []
        const walk = (el: El) => {
            out.push(...(el.relationships ?? []))
            for (const c of el.containers ?? []) walk(c)
            for (const c of el.components ?? []) walk(c)
        }
        for (const p of m?.people ?? []) walk(p)
        for (const s of m?.softwareSystems ?? []) walk(s)
        return out.filter(r => !r.linkedRelationshipId)
    }

    it.each(fidelitySeeds)('seed %i: the real parser stores the values c4hero meant', (seed) => {
        const ws = generateWorkspace(seed)
        const model = exportModel(serializeDSL(ws))
        expect(storedNames(model), `seed ${seed}`).toEqual(intendedNames(ws))

        const wantRels = ws.model.relationships.map(r => representable(r.description ?? '')).sort()
        const gotRels = authoredRelationships(model).map(r => r.description ?? '').sort()
        expect(gotRels, `seed ${seed} relationship descriptions`).toEqual(wantRels)
    })
})

// ─── Validation pass vs. the real parser (TEA-331) ────────────────────
//
// `validateForStructurizr` encodes rules read off the Structurizr CLI. Reading
// them off once proves nothing durable: the way to keep them honest is to
// generate workspaces that deliberately break each rule and check that the
// validator and the real parser agree about every one.
//
// The contract asserted here is two-way, and the directions are not equally
// important:
//
//   - No false negatives (the one that matters): if the CLI rejects the DSL,
//     the validator must have said something. A silent export the user can't
//     load anywhere else is the whole bug.
//   - No false positives: if the CLI accepts the DSL, the validator must be
//     silent. A warning nobody can act on is noise in the code pane.
describe.skipIf(!CLI_AVAILABLE)('validateForStructurizr agrees with the real parser', () => {
    it.each([
        { workspaceDirective: '!impliedRelationships false', modelDirective: '', elementDirective: '', viewsDirective: '', rejected: false },
        { workspaceDirective: '', modelDirective: '!impliedRelationships false', elementDirective: '', viewsDirective: '', rejected: false },
        { workspaceDirective: '', modelDirective: '', elementDirective: '!impliedRelationships false', viewsDirective: '', rejected: false },
        { workspaceDirective: '!impliedRelationships false', modelDirective: '!impliedRelationships true', elementDirective: '', viewsDirective: '', rejected: true },
        { workspaceDirective: '', modelDirective: '', elementDirective: '', viewsDirective: '!impliedRelationships false', rejected: true },
    ])('respects the emitted implication strategy: %j', ({ workspaceDirective, modelDirective, elementDirective, viewsDirective, rejected }) => {
        const { workspace } = parseDSL(`workspace {
            ${workspaceDirective}
            model {
                ${modelDirective}
                s = softwareSystem "S" {
                    ${elementDirective}
                    c = container "C"
                }
                t = softwareSystem "T"
                c -> t "uses"
                s -> t "uses"
            }
            views {
                ${viewsDirective}
            }
        }`)
        expect(validate(serializeDSL(workspace)) !== null).toBe(rejected)
        expect(validateForStructurizr(workspace).some(w => w.code === 'implied-duplicate-relationship')).toBe(rejected)
    })

    const RELAXATIONS: { name: string; relax: RelaxOptions }[] = [
        { name: 'empty names', relax: { emptyNames: true } },
        { name: 'invalid urls', relax: { invalidUrls: true } },
        { name: 'duplicate sibling names', relax: { duplicateSiblingNames: true } },
        { name: 'ancestor relationships', relax: { ancestorRelationships: true } },
        { name: 'implied duplicate relationships', relax: { impliedDuplicates: true } },
        { name: 'non-conformant view keys', relax: { badViewKeys: true } },
    ]
    const seeds = Array.from({ length: Number(process.env.CONFORMANCE_RELAX_SEEDS ?? 6) }, (_, i) => i + 1)

    const cases = RELAXATIONS.flatMap(({ name, relax }) => seeds.map(seed => ({ name, relax, seed })))

    it.each(cases)('$name, seed $seed', ({ relax, seed }) => {
        const ws = generateWorkspace(seed, { relax })
        const dsl = serializeDSL(ws)
        const complaint = validate(dsl)
        const warnings = validateForStructurizr(ws)
        const detail = `seed ${seed}\nCLI said: ${complaint ?? '(accepted)'}\nvalidator said: ${JSON.stringify(warnings, null, 2)}\n${dsl}`
        expect(warnings.length > 0, detail).toBe(complaint !== null)
    })

    it('the unrelaxed generator produces nothing for either to complain about', () => {
        for (const seed of seeds) {
            const ws = generateWorkspace(seed)
            expect(validateForStructurizr(ws), `seed ${seed}`).toEqual([])
        }
    })
})

describe('Structurizr conformance harness', () => {
    it('has the CLI installed when conformance is required', () => {
        if (process.env.STRUCTURIZR_CONFORMANCE !== '1') return
        expect(CLI_AVAILABLE, `Structurizr CLI not found at ${CLI}`).toBe(true)
    })
})

describe.skipIf(!CLI_AVAILABLE)('Structurizr CLI perspectives conformance', () => {
    it('round-trips perspectives on all elements, deployment nodes, instances, and relationships through the real Structurizr CLI', () => {
        const { workspace, errors } = parseDSL(`
            workspace "Perspectives Conformance" {
                model {
                    user = person "User" {
                        perspectives {
                            Security "Authenticates via OIDC" "High"
                            "Data Privacy" "PII owner"
                        }
                    }
                    sys = softwareSystem "Platform" {
                        perspectives {
                            Cost "Main platform" "$2,400/mo"
                        }
                        api = container "API" "REST API" "Go" {
                            perspectives {
                                Reliability "Multi-AZ" "99.95%"
                            }
                            auth = component "Auth" "JWT check" "Go" {
                                perspectives {
                                    Security "Zero-trust"
                                }
                            }
                        }
                    }
                    user -> api "Calls" "HTTPS" {
                        perspectives {
                            Security "TLS 1.3"
                            Latency "p99 < 80ms" "80ms"
                        }
                    }
                    deploymentEnvironment "Prod" {
                        aws = deploymentNode "AWS" {
                            perspectives {
                                Cost "Prod account" "$5k/mo"
                            }
                            alb = infrastructureNode "ALB" {
                                perspectives {
                                    Security "WAF enabled"
                                }
                            }
                            apiInst = containerInstance api {
                                perspectives {
                                    Availability "3 replicas" "3x"
                                }
                            }
                            sysInst = softwareSystemInstance sys {
                                perspectives {
                                    Tier "Critical" "T0"
                                }
                            }
                        }
                    }
                }
                views {
                    systemLandscape "Landscape" {
                        include *
                    }
                }
            }
        `)
        expect(errors).toEqual([])
        const dsl = serializeDSL(workspace)
        const exported = exportModel(dsl) as {
            model: {
                people: Array<{ perspectives?: unknown[]; relationships?: Array<{ perspectives?: unknown[] }> }>
                softwareSystems: Array<{
                    perspectives?: unknown[]
                    containers: Array<{ perspectives?: unknown[]; components: Array<{ perspectives?: unknown[] }> }>
                }>
                deploymentNodes: Array<{
                    perspectives?: unknown[]
                    infrastructureNodes: Array<{ perspectives?: unknown[] }>
                    containerInstances: Array<{ perspectives?: unknown[] }>
                    softwareSystemInstances: Array<{ perspectives?: unknown[] }>
                }>
            }
        }
        expect(exported.model.people[0].perspectives).toEqual([
            { name: 'Data Privacy', description: 'PII owner' },
            { name: 'Security', description: 'Authenticates via OIDC', value: 'High' },
        ])
        expect(exported.model.softwareSystems[0].perspectives).toEqual([
            { name: 'Cost', description: 'Main platform', value: '$2,400/mo' },
        ])
        expect(exported.model.softwareSystems[0].containers[0].perspectives).toEqual([
            { name: 'Reliability', description: 'Multi-AZ', value: '99.95%' },
        ])
        expect(exported.model.softwareSystems[0].containers[0].components[0].perspectives).toEqual([
            { name: 'Security', description: 'Zero-trust' },
        ])
        expect(exported.model.people[0].relationships?.[0].perspectives).toEqual([
            { name: 'Latency', description: 'p99 < 80ms', value: '80ms' },
            { name: 'Security', description: 'TLS 1.3' },
        ])
        expect(exported.model.deploymentNodes[0].perspectives).toEqual([
            { name: 'Cost', description: 'Prod account', value: '$5k/mo' },
        ])
        expect(exported.model.deploymentNodes[0].infrastructureNodes[0].perspectives).toEqual([
            { name: 'Security', description: 'WAF enabled' },
        ])
        expect(exported.model.deploymentNodes[0].containerInstances[0].perspectives).toEqual([
            { name: 'Availability', description: '3 replicas', value: '3x' },
        ])
        expect(exported.model.deploymentNodes[0].softwareSystemInstances[0].perspectives).toEqual([
            { name: 'Tier', description: 'Critical', value: 'T0' },
        ])
    })

    it('omits perspectives with an empty description even when a value is set so Structurizr accepts the DSL', () => {
        const { workspace } = parseDSL(`
            workspace "No Empty Desc" {
                model {
                    sys = softwareSystem "API"
                }
                views {
                    systemLandscape "Landscape" {
                        include *
                    }
                }
            }
        `)
        workspace.model.softwareSystems[0].perspectives = [
            { name: 'Latency', description: '', value: '80ms' },
            { name: 'Security', description: 'mTLS enforced', value: 'High' },
        ]
        const dsl = serializeDSL(workspace)
        expect(dsl).not.toContain('"Latency"')
        expect(dsl).toContain('"Security" "mTLS enforced" "High"')
        expect(validate(dsl)).toBeNull()
    })

    it('round-trips built-in and custom c4hero.status properties on relationships through the real Structurizr CLI', () => {
        const { workspace, errors } = parseDSL(`
            workspace "Relationship Status Conformance" {
                model {
                    u = person "User"
                    a = softwareSystem "API"
                    b = softwareSystem "Legacy"
                    u -> a "Calls" "HTTPS" {
                        properties {
                            "c4hero.status" "Live"
                        }
                    }
                    a -> b "Migrates from" "gRPC" {
                        properties {
                            "c4hero.status" "Deprecated"
                            "sla" "best-effort"
                        }
                    }
                    u -> b "Planned direct flow" {
                        properties {
                            "c4hero.status" "Awaiting sign-off"
                        }
                    }
                }
                views {
                    systemLandscape "Landscape" {
                        include *
                    }
                }
            }
        `)
        expect(errors).toEqual([])
        expect(workspace.model.relationships.map(r => r.status)).toEqual(['Live', 'Deprecated', 'Awaiting sign-off'])

        const dsl = serializeDSL(workspace)
        expect(validate(dsl)).toBeNull()

        const exported = exportModel(dsl)
        const rels = allRelationships(exported)
        expect(rels.find(r => r.description === 'Calls')?.properties?.['c4hero.status']).toBe('Live')
        expect(rels.find(r => r.description === 'Migrates from')?.properties).toMatchObject({
            'c4hero.status': 'Deprecated',
            sla: 'best-effort',
        })
        expect(rels.find(r => r.description === 'Planned direct flow')?.properties?.['c4hero.status']).toBe('Awaiting sign-off')
    })
})

describe.skipIf(!CLI_AVAILABLE)('Structurizr CLI animation conformance (TEA-411)', () => {
    it('accepts a saved file whose container and deployment views keep their animation steps', () => {
        const { workspace } = parseDSL(`
            workspace "Animation" {
                model {
                    customer = person "Customer"
                    shop = softwareSystem "Shop" {
                        web = container "Web"
                        api = container "API"
                        db = container "DB"
                        queue = container "Queue"
                    }
                    customer -> web "Uses"
                    web -> api "Calls"
                    api -> db "Reads"
                    api -> queue "Publishes"
                    deploymentEnvironment "Live" {
                        node = deploymentNode "Server" {
                            webInst = containerInstance web
                            apiInst = containerInstance api
                        }
                    }
                }
                views {
                    container shop "containers" {
                        include *
                        animation {
                            customer web
                            api
                            db queue
                        }
                    }
                    deployment shop "Live" "deploy" {
                        include *
                        animation {
                            webInst
                            apiInst
                        }
                    }
                }
            }
        `)
        // The CLI accepts instances in a deployment step but rejects a bare
        // deployment node ("No software system instances, container
        // instances, or infrastructure nodes were found").
        const saved = serializeDSL(workspace)
        expect(saved).toContain('animation {')
        expect(validate(saved)).toBeNull()
        const views = exportModel(saved).views as { containerViews: { animations: unknown[] }[]; deploymentViews: { animations: unknown[] }[] }
        expect(views.containerViews[0].animations).toHaveLength(3)
        expect(views.deploymentViews[0].animations).toHaveLength(2)
    })
})

describe.skipIf(!CLI_AVAILABLE)('Structurizr CLI include expression conformance (TEA-326)', () => {
    interface ExportedElement { id: string; name: string; containers?: ExportedElement[]; components?: ExportedElement[] }
    interface ExportedView { key: string; elements?: { id: string }[]; relationships?: unknown[] }

    /** Each static view of an export: its element names, sorted. */
    function exportedViews(exported: Record<string, unknown>): Record<string, string[]> {
        const m = exported.model as { people?: ExportedElement[]; softwareSystems?: ExportedElement[] }
        const names = new Map<string, string>()
        const walk = (elements: ExportedElement[] | undefined): void => {
            for (const e of elements ?? []) {
                names.set(e.id, e.name)
                walk(e.containers)
                walk(e.components)
            }
        }
        walk(m.people)
        walk(m.softwareSystems)
        const views = exported.views as Record<string, ExportedView[] | undefined>
        const out: Record<string, string[]> = {}
        for (const kind of ['systemLandscapeViews', 'systemContextViews', 'containerViews', 'componentViews']) {
            for (const v of views[kind] ?? []) out[v.key] = (v.elements ?? []).map(e => names.get(e.id) ?? e.id).sort()
        }
        return out
    }

    /** Each static view c4hero shows: its element names, sorted. */
    function shownViews(ws: Workspace): Record<string, string[]> {
        const names = new Map<string, string>()
        for (const p of ws.model.people) names.set(p.id, p.name)
        for (const sys of ws.model.softwareSystems) {
            names.set(sys.id, sys.name)
            for (const c of sys.containers) {
                names.set(c.id, c.name)
                for (const comp of c.components) names.set(comp.id, comp.name)
            }
        }
        const out: Record<string, string[]> = {}
        const { systemLandscapeViews, systemContextViews, containerViews, componentViews } = ws.views
        for (const v of [...systemLandscapeViews, ...systemContextViews, ...containerViews, ...componentViews]) {
            out[v.key] = v.elements.map(e => names.get(e.id) ?? e.id).sort()
        }
        return out
    }

    const MODEL = `
    model {
        u = person "User"
        admin = person "Admin" {
            tags "Staff"
        }
        visitor = person "Visitor"
        shop = softwareSystem "Shop" {
            web = container "Web" "" "React" {
                tags "Frontend"
            }
            api = container "API" "" "Java" {
                tags "Backend,Core"
                properties {
                    team core
                }
                ctrl = component "Controller" "" "Spring"
                repo = component "Repo" "" "JPA"
            }
            db = container "DB" "" "PostgreSQL" {
                tags "Database"
            }
            q = container "Queue" "" "java" {
                tags "database"
            }
            batch = container "Batch"
        }
        mail = softwareSystem "Mail" {
            tags "External"
            smtp = container "SMTP" "" "Java"
        }
        pay = softwareSystem "Payments" {
            tags "External,Core"
        }
        u -> web "Uses"
        admin -> api "Administers"
        web -> api "Calls"
        api -> db "Reads"
        ctrl -> repo "Uses"
        repo -> db "Queries"
        api -> smtp "Sends"
        api -> pay "Charges"
    }`

    // One view per expression form c4hero evaluates; each line as an author
    // would write it.
    const VIEWS = `
    views {
        systemLandscape "tagLand" {
            include element.tag==External
        }
        container shop "tagCont" {
            include element.tag==Database
        }
        container shop "tagAll" {
            include element.tag==Backend,Core
        }
        container shop "tagNot" {
            include element.tag!=Database
        }
        container shop "tech" {
            include element.technology==Java
        }
        container shop "techNot" {
            include element.technology!=Java
        }
        container shop "type" {
            include element.type==Container
        }
        container shop "typeLower" {
            include element.type==softwaresystem
        }
        container shop "people" {
            include element.type==Person
        }
        container shop "parent" {
            include element.parent==shop
        }
        container shop "afferent" {
            include ->api
        }
        container shop "efferent" {
            include api->
        }
        container shop "both" {
            include ->api->
        }
        container shop "elementEq" {
            include element==->db->
        }
        container shop "and" {
            include "element.type==Container && element.tag==Backend"
        }
        container shop "or" {
            include "element.tag==Database || element.tag==Frontend"
        }
        container shop "property" {
            include element.properties[team]==core
        }
        container shop "mixed" {
            include web element.tag==Database
            include u
        }
        container shop "wildcardMinus" {
            include *
            exclude element.tag==Database
        }
        container shop "typeMinusParent" {
            include element.type==Container
            exclude element.parent==mail
        }
        component api "components" {
            include element.technology==Spring
            include element.type==Person
        }
        systemContext shop "context" {
            include ->shop->
        }
        systemLandscape "defaultTag" {
            include element.tag==Element
        }
        container shop "quotedTag" {
            include "element.tag==Software System"
        }
        component api "componentNeighbours" {
            include ->ctrl->
        }
        container shop "notPermitted" {
            include element.type==Component
            include web
        }
        container shop "excludeThenInclude" {
            include element.type==Container
            exclude element.tag==Database
            include element.technology==PostgreSQL
        }
        container shop "excludeFirst" {
            exclude element.tag==Database
            include element.type==Container
        }
        container shop "excludeBeforeWildcard" {
            include element.tag==Frontend
            exclude element.technology==Java
            include *
            exclude element.tag==Database
        }
        systemContext shop "starAndRule" {
            include * element.type==Person
        }
        container shop "oneElement" {
            include element==api
        }
        systemLandscape "pairWithExpression" {
            include *
            exclude "element.tag!=Nope -> *"
        }
    }`

    const DSL = `workspace "Rules" {${MODEL}${VIEWS}\n}`

    it('c4hero shows what Structurizr draws for each expression form', () => {
        const { workspace, errors } = parseDSL(DSL)
        expect(errors).toEqual([])
        const structurizr = exportedViews(exportModel(DSL))
        expect(Object.keys(structurizr).length).toBeGreaterThan(20)
        expect(shownViews(workspace)).toEqual(structurizr)
    })

    it('a save keeps every expression as written, and Structurizr draws the same views', () => {
        const { workspace } = parseDSL(DSL)
        const saved = serializeDSL(workspace)
        for (const line of VIEWS.split('\n').map(l => l.trim()).filter(l => /^(include|exclude) /.test(l) && l !== 'include web element.tag==Database' && l !== 'include * element.type==Person')) {
            expect(saved).toContain(line)
        }
        expect(validate(saved)).toBeNull()
        expect(exportedViews(exportModel(saved))).toEqual(exportedViews(exportModel(DSL)))
    })

    it('keeps forms c4hero does not evaluate as written, in a file Structurizr accepts', () => {
        const dsl = `workspace {
    model {
        u = person "User"
        shop = softwareSystem "Shop" {
            web = container "Web"
            api = container "API"
        }
        u -> web "Uses" {
            tags "Async"
        }
        web -> api "Calls"
        deploymentEnvironment "Live" {
            deploymentNode "Server" {
                webInst = containerInstance web
            }
        }
    }
    views {
        container shop "relationshipTag" {
            include *
            exclude relationship.tag==Async
        }
        container shop "relationships" {
            include u web
            include relationship==*
        }
        container shop "elementNot" {
            include element!=web
        }
        container shop "unquotedPair" {
            include *
            exclude u->web
        }
        container shop "listMinusAsync" {
            include u web api
            exclude relationship.tag==Async
        }
        deployment shop "Live" "deploy" {
            include element.type==ContainerInstance
        }
    }
}`
        const { workspace, errors } = parseDSL(dsl)
        expect(errors).toEqual([])
        const saved = serializeDSL(workspace)
        for (const line of ['exclude relationship.tag==Async', 'include relationship==*', 'include element!=web', 'exclude u->web', 'include element.type==ContainerInstance']) {
            expect(saved).toContain(line)
        }
        expect(validate(saved)).toBeNull()
        // Statements apply in order: an element's include written after a
        // relationship exclude would bring its relationships back.
        const relationships = (exported: Record<string, unknown>) => Object.fromEntries(
            ((exported.views as Record<string, ExportedView[]>).containerViews ?? []).map(v => [v.key, v.relationships?.length ?? 0]))
        expect(relationships(exportModel(saved))).toEqual(relationships(exportModel(dsl)))
        // A relationship rule alone leaves the view a plain list.
        useWorkspaceStore.getState().loadWorkspace(workspace)
        useWorkspaceStore.getState().setActiveView('listMinusAsync')
        useWorkspaceStore.getState().removeElementsFromView('listMinusAsync', ['api'])
        useWorkspaceStore.getState().toggleElementInView('listMinusAsync', 'api')
        const edited = serializeDSL(useWorkspaceStore.getState().workspace!)
        expect(relationships(exportModel(edited)).listMinusAsync).toBe(relationships(exportModel(dsl)).listMinusAsync)
    })

    it('reads hierarchical identifiers in expressions as Structurizr does, and saves a file it accepts', () => {
        const dsl = `workspace {
    !identifiers hierarchical
    model {
        a = softwareSystem "A" {
            api = container "A-API" {
                c1 = component "A-C1"
            }
        }
        b = softwareSystem "B" {
            api = container "B-API" {
                c1 = component "B-C1"
            }
            db = container "B-DB" {
                dao = component "B-DAO"
            }
        }
        b.api.c1 -> b.db.dao "Uses"
    }
    views {
        component a.api "otherParent" {
            include element.parent==b.api
        }
        container b "couplings" {
            include ->b.db->
        }
        container b "uniqueName" {
            include element.parent==b
        }
    }
}`
        const { workspace, errors } = parseDSL(dsl)
        expect(errors).toEqual([])
        const structurizr = exportedViews(exportModel(dsl))
        expect(shownViews(workspace)).toEqual(structurizr)
        const saved = serializeDSL(workspace)
        expect(validate(saved)).toBeNull()
        expect(exportedViews(exportModel(saved))).toEqual(structurizr)
    })

    it('an element the model gains reaches every view whose rule selects it, as Structurizr will on reload', () => {
        const store = useWorkspaceStore.getState()
        store.loadWorkspace(parseDSL(DSL).workspace)
        store.setActiveView('type')
        useWorkspaceStore.getState().addContainer('mail', 'Archive', undefined, 'Database')
        useWorkspaceStore.getState().updateElement('batch', { technology: 'Java' })
        useWorkspaceStore.getState().updateElement('db', { tags: ['Element', 'Container'] })
        const ws = useWorkspaceStore.getState().workspace!
        const saved = serializeDSL(ws)
        expect(saved).toContain('include element.tag==Database')
        expect(validate(saved)).toBeNull()
        const structurizr = exportedViews(exportModel(saved))
        expect(structurizr.tagCont).toEqual(['Archive'])
        expect(structurizr.tech).toContain('Batch')
        expect(shownViews(ws)).toEqual(structurizr)
    })
})

describe.skipIf(!CLI_AVAILABLE)('Structurizr CLI animation playback conformance (TEA-412)', () => {
    // What each build-up frame shows must be what Structurizr's own export
    // says each animation step shows: the elements named so far (plus, on a
    // deployment view, the deployment nodes that hold them) and the
    // relationships whose ends are both shown. Ids differ between the two
    // models, so both sides are compared by name.
    const DSL = `
        workspace "Animation" {
            model {
                customer = person "Customer"
                admin = person "Admin"
                shop = softwareSystem "Shop" {
                    web = container "Web" {
                        controller = component "Controller"
                        service = component "Service"
                        repo = component "Repository"
                    }
                    api = container "API"
                    db = container "DB"
                    queue = container "Queue"
                }
                other = softwareSystem "Other"
                customer -> web "Uses"
                admin -> web "Administers"
                web -> api "Calls"
                api -> db "Reads"
                api -> queue "Publishes"
                api -> other "Notifies"
                controller -> service "Delegates"
                service -> repo "Loads"
                // Declared before the component one that would imply it: c4hero
                // derives deployment instance relationships from container
                // relationships only, not from ones implied by components.
                web -> db "Queries"
                repo -> db "Queries"
                deploymentEnvironment "Live" {
                    server = deploymentNode "Server" {
                        inner = deploymentNode "Inner" {
                            webInst = containerInstance web
                        }
                        apiInst = containerInstance api
                        lb = infrastructureNode "Load Balancer"
                    }
                    dbServer = deploymentNode "DB Server" {
                        dbInst = containerInstance db
                    }
                }
            }
            views {
                systemContext shop "context" {
                    include *
                    animation {
                        shop
                        customer admin
                    }
                }
                container shop "containers" {
                    include *
                    animation {
                        customer web
                        api db
                        queue
                    }
                }
                component web "components" {
                    include *
                    animation {
                        controller
                        service repo
                    }
                }
                deployment shop "Live" "deploy" {
                    include *
                    animation {
                        apiInst
                        webInst lb
                        dbInst
                    }
                }
            }
        }
    `

    interface ExportedElement {
        id: string
        name?: string
        containerId?: string
        softwareSystemId?: string
        relationships?: { id: string; sourceId: string; destinationId: string; description?: string }[]
    }
    interface ExportedView {
        key: string
        elements: { id: string }[]
        animations?: { order: number; elements?: string[]; relationships?: string[] }[]
    }

    it('shows at each step the elements and relationships the Structurizr export lists for it', () => {
        const { workspace, errors } = parseDSL(DSL)
        expect(errors).toEqual([])
        const exported = exportModel(DSL) as { model: unknown; views: Record<string, unknown> }

        // Structurizr side: id -> name, relationship id -> "from->to:description".
        const exportedElements = new Map<string, ExportedElement>()
        const walk = (value: unknown) => {
            if (Array.isArray(value)) { value.forEach(walk); return }
            if (!value || typeof value !== 'object') return
            const obj = value as Record<string, unknown>
            if (typeof obj.id === 'string' && !('sourceId' in obj)) exportedElements.set(obj.id, obj as unknown as ExportedElement)
            Object.values(obj).forEach(walk)
        }
        walk(exported.model)
        const exportedName = (id: string): string => {
            const el = exportedElements.get(id)!
            if (el.containerId) return `instance of ${exportedElements.get(el.containerId)!.name}`
            if (el.softwareSystemId) return `instance of ${exportedElements.get(el.softwareSystemId)!.name}`
            return el.name!
        }
        const exportedRel = new Map<string, string>()
        for (const el of exportedElements.values()) {
            for (const r of el.relationships ?? []) {
                exportedRel.set(r.id, `${exportedName(r.sourceId)}->${exportedName(r.destinationId)}:${r.description ?? ''}`)
            }
        }

        // c4hero side.
        const c4Names = new Map<string, string>()
        for (const p of workspace.model.people) c4Names.set(p.id, p.name)
        for (const s of workspace.model.softwareSystems) {
            c4Names.set(s.id, s.name)
            for (const c of s.containers) {
                c4Names.set(c.id, c.name)
                for (const comp of c.components) c4Names.set(comp.id, comp.name)
            }
        }
        const containerName = new Map(workspace.model.softwareSystems.flatMap(s => s.containers.map(c => [c.id, c.name] as const)))
        const visitNode = (node: DeploymentNode) => {
            c4Names.set(node.id, node.name)
            for (const i of node.containerInstances) c4Names.set(i.id, `instance of ${containerName.get(i.containerId)}`)
            for (const n of node.infrastructureNodes) c4Names.set(n.id, n.name)
            node.children.forEach(visitNode)
        }
        for (const env of workspace.model.deploymentEnvironments) env.deploymentNodes.forEach(visitNode)

        const c4Views = [
            ...workspace.views.systemContextViews,
            ...workspace.views.containerViews,
            ...workspace.views.componentViews,
            ...workspace.views.deploymentViews,
        ]
        const exportedViews = Object.values(exported.views).flatMap(v => (Array.isArray(v) ? v as ExportedView[] : []))
        let compared = 0
        for (const view of c4Views) {
            const exportedView = exportedViews.find(v => v.key === view.key)!
            const steps = [...(exportedView.animations ?? [])].sort((a, b) => a.order - b.order)
            const frames = buildBuildUpFrames(workspace, view)
            expect(frames.length, view.key).toBeGreaterThanOrEqual(steps.length)

            const relKeys = new Map<string, string>()
            const drawnRels = [
                ...workspace.model.relationships,
                ...(view.type === 'deployment' ? deploymentViewRelationships(workspace.model, view) : []),
            ]
            for (const r of drawnRels) relKeys.set(r.id, `${c4Names.get(r.sourceId)}->${c4Names.get(r.destinationId)}:${r.description ?? ''}`)
            for (const r of wildcardImpliedRelationships(workspace.model, view)) {
                relKeys.set(r.id, `${c4Names.get(r.sourceId)}->${c4Names.get(r.destinationId)}:${r.relationship.description ?? ''}`)
            }

            const shownElements = new Set<string>()
            const shownRels = new Set<string>()
            steps.forEach((step, i) => {
                for (const id of step.elements ?? []) shownElements.add(exportedName(id))
                for (const id of step.relationships ?? []) shownRels.add(exportedRel.get(id)!)
                expect([...frames[i].visibleIds].map(id => c4Names.get(id)).sort(), `${view.key} step ${i + 1} elements`)
                    .toEqual([...shownElements].sort())
                expect([...buildUpRelationshipIds(workspace, view, frames[i])].map(id => relKeys.get(id)).sort(), `${view.key} step ${i + 1} relationships`)
                    .toEqual([...shownRels].sort())
                compared++
            })

            // Elements no step names are in the view's element list but in no
            // step: the last frame adds them, so it shows the whole view.
            const last = frames[frames.length - 1]
            expect([...last.visibleIds].map(id => c4Names.get(id)).sort(), `${view.key} whole view`)
                .toEqual(exportedView.elements.map(e => exportedName(e.id)).sort())
            expect(last.implicit, view.key).toBe(frames.length > steps.length)
        }
        expect(compared).toBe(10)
    })
})
