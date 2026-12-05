// The repository scan end to end over fixture trees: file tree → manifest
// facts → container-level proposal, with no AI and no network.

import { describe, it, expect } from 'vitest'
import * as fs from 'node:fs/promises'
import { scanRepository, memoryTree, nodeFsTree, directoryHandleTree, type ScanProposal } from '.'
import { POLYGLOT_REPO } from '@/lib/testing/repoScanFixtures'
import { fakeDirectoryHandle } from '@/lib/testing/fakeDirectoryHandle'

function byName(p: ScanProposal, name: string) {
  const el = p.elements.find((e) => e.name === name)
  if (!el) throw new Error(`no element ${name}; have ${p.elements.map((e) => e.name).join(', ')}`)
  return el
}

function edges(p: ScanProposal): string[] {
  const n = (k: string) => p.elements.find((e) => e.key === k)!.name
  return p.relationships.map((r) => `${n(r.sourceKey)} -> ${n(r.destinationKey)}`).sort()
}

describe('scanRepository — polyglot monorepo', () => {
  it('proposes one container per deployable unit, with technology from its manifest', async () => {
    const { proposal } = await scanRepository(memoryTree('acme-shop', POLYGLOT_REPO))
    expect(proposal.systemName).toBe('acme-shop')
    const containers = proposal.elements.filter((e) => e.kind === 'container' && e.suggested)
    expect(containers.map((e) => [e.name, e.technology, e.path])).toEqual([
      ['web', 'TypeScript, Next.js', 'apps/web'],
      ['Gateway', 'C#, ASP.NET Core', 'dotnet/Gateway'],
      ['orders', 'Java, Spring Boot', 'jvm/orders'],
      ['api', 'Go, Gin', 'services/api'],
      ['billing', 'Rust, Axum', 'services/billing'],
      ['acme-worker', 'Python, Celery', 'services/worker'],
    ])
    expect(byName(proposal, 'web').description).toBe('Storefront')
  })

  it('proposes libraries and developer tools unselected, saying why', async () => {
    const { proposal } = await scanRepository(memoryTree('acme-shop', POLYGLOT_REPO))
    for (const name of ['ui', 'Shared', 'common']) {
      expect(byName(proposal, name).suggested).toBe(false)
      expect(byName(proposal, name).note).toMatch(/Library/)
    }
    expect(byName(proposal, 'adminer').suggested).toBe(false)
    expect(byName(proposal, 'adminer').note).toMatch(/Developer tool/)
  })

  it('turns compose images and client libraries into datastores, queues and external systems — once each', async () => {
    const { proposal } = await scanRepository(memoryTree('acme-shop', POLYGLOT_REPO))
    const infra = proposal.elements.filter((e) => e.kind !== 'container')
    expect(infra.map((e) => [e.kind, e.name, e.tags])).toEqual([
      ['datastore', 'PostgreSQL', ['Database']],
      ['datastore', 'Redis', ['Database']],
      ['queue', 'Apache Kafka', ['Queue']],
      ['external', 'Stripe', []],
    ])
    // Infrastructure has no code location of its own.
    expect(infra.every((e) => e.path === undefined)).toBe(true)
  })

  it('relates elements only from manifest facts', async () => {
    const { proposal } = await scanRepository(memoryTree('acme-shop', POLYGLOT_REPO))
    expect(edges(proposal)).toEqual([
      'Gateway -> Redis',           // csproj client library → the compose redis
      'Gateway -> Shared',          // csproj ProjectReference
      'acme-worker -> Apache Kafka',
      'acme-worker -> PostgreSQL',
      'adminer -> PostgreSQL',      // compose links
      'api -> PostgreSQL',
      'api -> Redis',
      'billing -> PostgreSQL',
      'billing -> common',          // Cargo path dependency
      'orders -> Apache Kafka',
      'orders -> PostgreSQL',
      'web -> Stripe',
      'web -> api',                 // compose depends_on
      'web -> ui',                  // npm workspace dependency
    ])
    const api = proposal.relationships.find((r) => r.key === 'unit:services/api:go->compose:|db')!
    // depends_on and the pgx import agree: one edge, both pieces of evidence,
    // the client library as its technology.
    expect(api.description).toBe('Reads from and writes to')
    expect(api.technology).toBe('github.com/jackc/pgx/v5')
    expect(api.evidence).toEqual(['docker-compose.yml', 'services/api/go.mod'])
  })

  it('leaves dev/test dependencies out', async () => {
    const { proposal, facts } = await scanRepository(memoryTree('acme-shop', POLYGLOT_REPO))
    // billing's redis is a dev-dependency; orders' junit is test scope.
    expect(edges(proposal)).not.toContain('billing -> Redis')
    const orders = facts.find((f) => f.kind === 'unit' && f.name === 'orders')
    expect(orders && 'dependencies' in orders && orders.dependencies).not.toContain('org.junit.jupiter:junit-jupiter')
    // The .NET test project is not a unit at all.
    expect(proposal.elements.some((e) => e.name.includes('Tests'))).toBe(false)
  })

  it('records evidence for every element and relationship', async () => {
    const { proposal } = await scanRepository(memoryTree('acme-shop', POLYGLOT_REPO))
    expect(byName(proposal, 'api').evidence).toEqual(['services/api/go.mod', 'services/api/Dockerfile', 'docker-compose.yml'])
    for (const el of proposal.elements) expect(el.evidence.length).toBeGreaterThan(0)
    for (const r of proposal.relationships) expect(r.evidence.length).toBeGreaterThan(0)
  })

  it('reports what it read and what it skipped', async () => {
    const { report } = await scanRepository(memoryTree('acme-shop', POLYGLOT_REPO))
    expect(report.manifests.map((m) => m.path)).toContain('services/api/go.mod')
    expect(report.manifests.map((m) => m.path)).not.toContain('services/worker/requirements-dev.txt')
    expect(report.skipped).toEqual([
      { path: 'generated', reason: 'gitignored' },
      { path: 'node_modules', reason: 'ignored' },
      { path: 'apps/web/dist', reason: 'ignored' },
    ])
    expect(report.capped).toBe(false)
    expect(report.bytesRead).toBe(report.manifests.reduce((n, m) => n + m.bytes, 0))
  })

  it('is deterministic', async () => {
    const a = await scanRepository(memoryTree('acme-shop', POLYGLOT_REPO))
    const b = await scanRepository(memoryTree('acme-shop', Object.fromEntries(Object.entries(POLYGLOT_REPO).reverse())))
    expect(JSON.stringify(b)).toBe(JSON.stringify(a))
  })

  it('reads the same through a File System Access directory handle', async () => {
    const viaHandle = await scanRepository(directoryHandleTree(fakeDirectoryHandle('acme-shop', POLYGLOT_REPO)))
    const viaMemory = await scanRepository(memoryTree('acme-shop', POLYGLOT_REPO))
    expect(viaHandle.proposal).toEqual(viaMemory.proposal)
  })
})

describe('scanRepository — smaller shapes', () => {
  it('names a root-level unit after the repository, told apart from the system of the same name', async () => {
    const { proposal } = await scanRepository(memoryTree('svc', { 'requirements.txt': 'flask==3.0\nredis\n' }))
    expect(proposal.elements.map((e) => [e.name, e.technology, e.path])).toEqual([
      ['svc (Flask)', 'Python, Flask', '.'],
      ['Redis', 'Redis', undefined],
    ])
  })

  it('merges two manifests for the same unit', async () => {
    const { proposal } = await scanRepository(memoryTree('svc', {
      'pyproject.toml': '[project]\nname = "svc-api"\ndependencies = ["fastapi"]\n',
      'requirements.txt': 'fastapi\npsycopg2-binary\n',
    }))
    const el = byName(proposal, 'svc-api')
    expect(el.evidence).toEqual(['pyproject.toml', 'requirements.txt'])
    expect(edges(proposal)).toEqual(['svc-api -> PostgreSQL'])
  })

  it('proposes a folder with only a requirements.txt unticked, unless something else says it runs', async () => {
    const { proposal } = await scanRepository(memoryTree('r', {
      'docs/requirements.txt': 'sphinx\nfuro\n',
      // A web framework is evidence of a service, as in every other reader.
      'api/requirements.txt': 'fastapi\nuvicorn\n',
      // Beside a pyproject.toml the requirements.txt decides nothing.
      'lib/pyproject.toml': '[project]\nname = "lib"\n',
      'lib/requirements.txt': 'requests\n',
      // An image is built from it: it runs.
      'job/requirements.txt': 'requests\n',
      'job/Dockerfile': 'FROM python:3.12\n',
    }))
    expect(proposal.elements.map((e) => [e.name, e.suggested])).toEqual([['api', true], ['docs', false], ['job', true], ['lib', true]])
    expect(byName(proposal, 'docs').note).toMatch(/Only a requirements\.txt/)
    expect(byName(proposal, 'docs').evidence).toEqual(['docs/requirements.txt'])
    expect(byName(proposal, 'lib').note).toBeUndefined()
  })

  it('labels OpenSearch and Redpanda as themselves, and reads no broker into kombu', async () => {
    const { proposal } = await scanRepository(memoryTree('r', {
      'search/package.json': JSON.stringify({ name: 'search', scripts: { start: 'x' }, dependencies: { '@opensearch-project/opensearch': '2' } }),
      'worker/pyproject.toml': '[project]\nname = "worker"\ndependencies = ["kombu", "opensearch-py"]\n',
    }))
    expect(proposal.elements.filter((e) => e.kind !== 'container').map((e) => [e.kind, e.name, e.technology])).toEqual([
      ['datastore', 'OpenSearch', 'OpenSearch'],
    ])
    expect(edges(proposal)).toEqual(['search -> OpenSearch', 'worker -> OpenSearch'])

    const compose = await scanRepository(memoryTree('r', {
      'docker-compose.yml': 'services:\n  search:\n    image: opensearchproject/opensearch:2\n  bus:\n    image: redpandadata/redpanda:v24\n',
      // Kafka and Elasticsearch clients talk to the wire-compatible services
      // the repo actually runs, instead of adding a second broker and index.
      'svc/package.json': JSON.stringify({ name: 'svc', scripts: { start: 'x' }, dependencies: { kafkajs: '2', '@elastic/elasticsearch': '7' } }),
    }))
    expect(compose.proposal.elements.filter((e) => e.kind !== 'container').map((e) => [e.kind, e.name, e.tags])).toEqual([
      ['datastore', 'OpenSearch', ['Database']],
      ['queue', 'Redpanda', ['Queue']],
    ])
    expect(edges(compose.proposal)).toEqual(['svc -> OpenSearch', 'svc -> Redpanda'])
  })

  it('makes a container from a folder that only has a Dockerfile', async () => {
    const { proposal } = await scanRepository(memoryTree('r', { 'proxy/Dockerfile': 'FROM nginx:1.27-alpine\n' }))
    expect(proposal.elements.map((e) => [e.name, e.technology, e.path])).toEqual([['proxy', 'Nginx', 'proxy']])
  })

  it('makes a container from a compose service built from a folder without a manifest', async () => {
    const { proposal } = await scanRepository(memoryTree('r', {
      'compose.yaml': 'services:\n  site:\n    build: ./site\n    image: node:20\n  edge:\n    image: traefik:v3\n    depends_on: [site]\n',
    }))
    expect(proposal.elements.map((e) => [e.name, e.technology, e.path, e.suggested])).toEqual([
      ['site', 'Node.js', 'site', true],
      ['edge', 'Traefik', undefined, true],
    ])
    expect(edges(proposal)).toEqual(['edge -> site'])
  })

  it('selects a library once something deploys it', async () => {
    const { proposal } = await scanRepository(memoryTree('r', {
      'lib/package.json': JSON.stringify({ name: 'lib', main: 'index.js' }),
      'lib/Dockerfile': 'FROM node:20\n',
    }))
    expect(byName(proposal, 'lib').suggested).toBe(true)
    expect(byName(proposal, 'lib').note).toBeUndefined()
  })

  it('names two instances of the same infrastructure after their services', async () => {
    const { proposal } = await scanRepository(memoryTree('r', {
      'docker-compose.yml': 'services:\n  api:\n    build: ./api\n    depends_on: [orders-db]\n  orders-db:\n    image: postgres\n  audit-db:\n    image: postgres\n',
      'api/package.json': JSON.stringify({ name: 'api', scripts: { start: 'node .' }, dependencies: { pg: '8' } }),
    }))
    expect(proposal.elements.map((e) => e.name)).toEqual(['api', 'PostgreSQL (orders-db)', 'PostgreSQL (audit-db)'])
    // The pg client goes to the database api's service depends on.
    expect(edges(proposal)).toEqual(['api -> PostgreSQL (orders-db)'])
  })

  it('falls back to one generic element when the instance is ambiguous', async () => {
    const { proposal } = await scanRepository(memoryTree('r', {
      'docker-compose.yml': 'services:\n  a:\n    image: postgres\n  b:\n    image: postgres\n',
      'api/package.json': JSON.stringify({ name: 'api', scripts: { start: 'x' }, dependencies: { pg: '8' } }),
    }))
    expect(edges(proposal)).toEqual(['api -> PostgreSQL'])
  })

  it('disambiguates name collisions', async () => {
    const { proposal } = await scanRepository(memoryTree('r', {
      'a/package.json': JSON.stringify({ name: 'server', scripts: { start: 'x' } }),
      'b/package.json': JSON.stringify({ name: 'server', scripts: { start: 'x' } }),
    }))
    expect(proposal.elements.map((e) => [e.name, e.aliases])).toEqual([
      ['server (a)', ['a', 'server']],
      ['server (b)', ['b', 'server']],
    ])
  })

  it('tells apart same-named units in one folder, where the path hint is the same', async () => {
    const { proposal } = await scanRepository(memoryTree('r', {
      'svc/package.json': JSON.stringify({ name: 'svc', scripts: { start: 'x' } }),
      'svc/pyproject.toml': '[project]\nname = "svc"\ndependencies = ["fastapi"]\n',
    }))
    const names = proposal.elements.map((e) => e.name)
    expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(names.length)
  })

  it('a compose build mapping without a context builds the compose folder', async () => {
    const { proposal } = await scanRepository(memoryTree('r', {
      'docker-compose.yml': 'services:\n  api:\n    build:\n      dockerfile: Dockerfile.api\n    depends_on: [db]\n  db:\n    image: postgres\n',
    }))
    expect(proposal.elements.map((e) => e.name)).toEqual(['api', 'PostgreSQL'])
    expect(edges(proposal)).toEqual(['api -> PostgreSQL'])
  })

  it('drops pnpm / Cargo / Maven / Gradle / Go workspace roots and keeps their members', async () => {
    const { proposal } = await scanRepository(memoryTree('mono', {
      'package.json': JSON.stringify({ name: 'mono', scripts: { dev: 'turbo dev' } }),
      'pnpm-workspace.yaml': 'packages:\n  - apps/*\n',
      'apps/a/package.json': JSON.stringify({ name: 'a', scripts: { start: 'x' } }),
      'Cargo.toml': '[workspace]\nmembers = ["crates/*"]\n',
      'crates/c/Cargo.toml': '[package]\nname = "c"\n[[bin]]\nname = "c"\n',
      'pom.xml': '<project><groupId>g</groupId><artifactId>parent</artifactId><packaging>pom</packaging><modules><module>m</module></modules></project>',
      'm/pom.xml': '<project><groupId>g</groupId><artifactId>m</artifactId><packaging>war</packaging></project>',
      'settings.gradle': "rootProject.name = 'mono'\ninclude 'g1'\n",
      'build.gradle': "plugins { id 'java' }\n",
      'g1/build.gradle': "plugins { id 'application' }\n",
      'go.work': 'go 1.22\nuse ./svc\n',
      'go.mod': 'module example.com/mono\n',
      'svc/go.mod': 'module example.com/mono/svc\n',
    }))
    expect(proposal.elements.map((e) => e.name).sort()).toEqual(['a', 'c', 'g1', 'm', 'svc'])
  })

  it('reports a manifest it cannot parse and carries on', async () => {
    const { proposal, report } = await scanRepository(memoryTree('r', {
      'bad/package.json': '{ not json',
      'good/package.json': JSON.stringify({ name: 'good', scripts: { start: 'x' } }),
    }))
    expect(proposal.elements.map((e) => e.name)).toEqual(['good'])
    expect(report.skipped).toContainEqual({ path: 'bad/package.json', reason: 'unparsable' })
    expect(report.skippedCounts.unparsable).toBe(1)
  })

  it('proposes nothing for a folder without manifests', async () => {
    const { proposal, report } = await scanRepository(memoryTree('notes', { 'README.md': '# hi' }))
    expect(proposal.elements).toEqual([])
    expect(report.manifests).toEqual([])
  })
})

describe('scanRepository under Node', () => {
  it('scans this repository through node:fs/promises', async () => {
    const { proposal, report } = await scanRepository(nodeFsTree(fs, process.cwd(), 'c4hero'))
    const app = proposal.elements.find((e) => e.path === '.')
    expect(app).toMatchObject({ kind: 'container', name: 'c4hero (React)', technology: 'TypeScript, React', suggested: true, aliases: ['c4hero'] })
    expect(report.skipped).toContainEqual({ path: 'node_modules', reason: 'ignored' })
    expect(report.capped).toBe(false)
  })
})
