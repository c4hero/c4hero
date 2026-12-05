// The bounded walk: ignores, .gitignore, and every cap, each reported.

import { describe, it, expect } from 'vitest'
import { collectManifests, compileGitignore, MAX_SKIPPED_LISTED } from './walk'
import { memoryTree, nodeFsTree, pathSegments, type NodeFsLike } from './trees'
import { MANIFEST_READERS } from './readers'
import { DEFAULT_SCAN_LIMITS, type RepoTree, type ScanLimits } from './types'

const pkg = (name: string) => JSON.stringify({ name, scripts: { start: 'x' } })
const walk = (tree: RepoTree, limits: Partial<ScanLimits> = {}) =>
  collectManifests(tree, MANIFEST_READERS, { ...DEFAULT_SCAN_LIMITS, ...limits })

describe('compileGitignore', () => {
  const ignored = compileGitignore([
    '# comment', '', 'logs/', '*.tmp', '/root-only', 'a/**/deep', '!keep', 'x?z', 'docs/**',
  ].join('\n'))
  it.each([
    ['logs', true, true],
    ['src/logs', true, true],
    ['logs', false, false],        // trailing slash: directories only
    ['notes.tmp', false, true],
    ['src/notes.tmp', false, true],
    ['root-only', true, true],
    ['src/root-only', true, false], // anchored at the root
    ['a/deep', true, true],
    ['a/b/c/deep', true, true],
    ['keep', true, false],          // negations are not supported, and not applied
    ['xyz', false, true],
    ['docs/site', true, true],
    ['src/main.ts', false, false],
  ])('%s (dir=%s) → %s', (path, isDir, expected) => {
    expect(ignored(path, isDir)).toBe(expected)
  })
})

describe('collectManifests', () => {
  it('skips dependency, build-output and hidden folders', async () => {
    const { manifests, report } = await walk(memoryTree('r', {
      'package.json': pkg('root'),
      'node_modules/x/package.json': pkg('x'),
      'vendor/y/go.mod': 'module y\n',
      'target/z/Cargo.toml': '[package]\nname="z"\n',
      '.github/actions/a/package.json': pkg('a'),
      'src/app/package.json': pkg('app'),
    }))
    expect(manifests.map((m) => m.path)).toEqual(['package.json', 'src/app/package.json'])
    expect(report.skippedCounts).toEqual({ ignored: 4 })
    expect(report.capped).toBe(false)
  })

  it('honours the root .gitignore for folders and manifests', async () => {
    const { manifests, report } = await walk(memoryTree('r', {
      '.gitignore': 'sandbox/\nlegacy-compose.yml\n',
      'sandbox/package.json': pkg('s'),
      'legacy-compose.yml': 'services: {}\n',
      'compose.yml': 'services: {}\n',
    }))
    expect(manifests.map((m) => m.path)).toEqual(['compose.yml'])
    expect(report.skipped).toEqual([{ path: 'sandbox', reason: 'gitignored' }])
  })

  it('stops descending at maxDepth', async () => {
    const { manifests, report } = await walk(memoryTree('r', {
      'a/package.json': pkg('a'),
      'a/b/package.json': pkg('b'),
      'a/b/c/package.json': pkg('c'),
    }), { maxDepth: 2 })
    expect(manifests.map((m) => m.path)).toEqual(['a/package.json', 'a/b/package.json'])
    expect(report.skipped).toEqual([{ path: 'a/b/c', reason: 'depth' }])
    expect(report.capped).toBe(true)
  })

  it('stops at maxEntries and lists what was left', async () => {
    const { manifests, report } = await walk(memoryTree('r', {
      'a/package.json': pkg('a'),
      'b/package.json': pkg('b'),
      'c/package.json': pkg('c'),
    }), { maxEntries: 4 })
    // root: a, b, c (3 entries) + a/package.json (4th) — then the cap.
    expect(manifests.map((m) => m.path)).toEqual(['a/package.json'])
    expect(report.entriesSeen).toBe(4)
    expect(report.skippedCounts['entry-cap']).toBe(2)
    expect(report.capped).toBe(true)
  })

  it('stops at maxManifests', async () => {
    const { manifests, report } = await walk(memoryTree('r', {
      'a/package.json': pkg('a'), 'b/package.json': pkg('b'), 'c/package.json': pkg('c'),
    }), { maxManifests: 2 })
    expect(manifests).toHaveLength(2)
    expect(report.skipped).toEqual([{ path: 'c/package.json', reason: 'manifest-cap' }])
  })

  it('past the manifest cap, keeps walking and counts only the manifests it passed over', async () => {
    const { manifests, report } = await walk(memoryTree('r', {
      'a/package.json': pkg('a'), 'a/README.md': 'x', 'a/src/index.ts': 'x',
      'b/package.json': pkg('b'), 'b/notes.txt': 'x',
      'c/package.json': pkg('c'), 'c/main.ts': 'x', 'c/deep/go.mod': 'module d\n', 'c/deep/main.go': 'x',
      'zz.md': 'x',
    }), { maxManifests: 2 })
    expect(manifests.map((m) => m.path)).toEqual(['a/package.json', 'b/package.json'])
    // Not the source files, READMEs or folders that came after the cap.
    expect(report.skipped).toEqual([
      { path: 'c/package.json', reason: 'manifest-cap' },
      { path: 'c/deep/go.mod', reason: 'manifest-cap' },
    ])
    expect(report.skippedCounts).toEqual({ 'manifest-cap': 2 })
    expect(report.capped).toBe(true)
  })

  it('past the entry cap, counts the folders and manifests left, not other files', async () => {
    const { report } = await walk(memoryTree('r', {
      'a/package.json': pkg('a'), 'a/x.ts': 'x', 'a/y.ts': 'x', 'a/node_modules/p/package.json': pkg('p'),
      'b/package.json': pkg('b'),
    }), { maxEntries: 3 })
    // root: a, b (2) + a/node_modules (3rd) — then the cap. Left over: the
    // manifest a/package.json and the unvisited folder b; x.ts and y.ts are not counted.
    expect(report.skipped).toEqual([
      { path: 'a/node_modules', reason: 'ignored' },
      { path: 'a/package.json', reason: 'entry-cap' },
      { path: 'b', reason: 'entry-cap' },
    ])
  })

  it('reads a Python virtualenv by its pyvenv.cfg, not by a folder called env', async () => {
    const { manifests, report } = await walk(memoryTree('r', {
      'packages/env/package.json': pkg('env'),
      'services/api/env/pyvenv.cfg': 'home = /usr/bin\n',
      'services/api/env/lib/requirements.txt': 'flask\n',
      'services/api/myvenv/pyvenv.cfg': 'home = /usr/bin\n',
      'services/api/myvenv/pyproject.toml': '[project]\nname = "vendored"\n',
      'services/api/pyproject.toml': '[project]\nname = "api"\n',
      // Still skipped by name.
      'tools/bin/package.json': pkg('bin'), 'build/package.json': pkg('build'), 'out/package.json': pkg('out'),
      'vendor/package.json': pkg('vendor'), 'tmp/package.json': pkg('tmp'), 'temp/package.json': pkg('temp'),
    }))
    expect(manifests.map((m) => m.path)).toEqual(['packages/env/package.json', 'services/api/pyproject.toml'])
    expect(report.skipped.filter((s) => s.path.startsWith('services'))).toEqual([
      { path: 'services/api/env', reason: 'ignored' },
      { path: 'services/api/myvenv', reason: 'ignored' },
    ])
    expect(report.skipped.map((s) => s.path).filter((p) => !p.startsWith('services')).sort()).toEqual(['build', 'out', 'temp', 'tmp', 'tools/bin', 'vendor'])
  })

  it('skips a manifest over maxFileBytes without reading it', async () => {
    const big = JSON.stringify({ name: 'big', description: 'x'.repeat(200) })
    const { manifests, report } = await walk(memoryTree('r', { 'package.json': big, 'a/go.mod': 'module a\n' }), { maxFileBytes: 100 })
    expect(manifests.map((m) => m.path)).toEqual(['a/go.mod'])
    expect(report.skipped).toEqual([{ path: 'package.json', reason: 'too-large' }])
    expect(report.capped).toBe(true)
  })

  it('stops at the total byte budget', async () => {
    const { manifests, report } = await walk(memoryTree('r', {
      'a/package.json': pkg('a'), 'b/package.json': pkg('b'), 'c/package.json': pkg('c'),
    }), { maxTotalBytes: pkg('a').length * 2 })
    expect(manifests).toHaveLength(2)
    expect(report.skipped).toEqual([{ path: 'c/package.json', reason: 'byte-budget' }])
    expect(report.bytesRead).toBe(pkg('a').length * 2)
  })

  it('passes over a manifest that does not fit the byte budget and reads a smaller one after it', async () => {
    const big = JSON.stringify({ name: 'big', description: 'x'.repeat(300) })
    const { manifests, report } = await walk(memoryTree('r', {
      'a/package.json': pkg('a'), 'b/package.json': big, 'c/package.json': pkg('c'), 'c/readme.md': 'x',
    }), { maxTotalBytes: pkg('a').length * 2 + 10 })
    expect(manifests.map((m) => m.path)).toEqual(['a/package.json', 'c/package.json'])
    expect(report.skipped).toEqual([{ path: 'b/package.json', reason: 'byte-budget' }])
    expect(report.capped).toBe(true)
  })

  it('reports folders and files the tree cannot read, and continues', async () => {
    const inner = memoryTree('r', { 'ok/package.json': pkg('ok'), 'locked/package.json': pkg('l'), 'broken.csproj': '' })
    const tree: RepoTree = {
      name: 'r',
      list: (dir) => (dir === 'locked' ? Promise.reject(new Error('EACCES')) : inner.list(dir)),
      read: (path, max) => (path === 'broken.csproj' ? Promise.reject(new Error('EIO')) : inner.read(path, max)),
    }
    const { manifests, report } = await walk(tree)
    expect(manifests.map((m) => m.path)).toEqual(['ok/package.json'])
    expect(report.skipped).toEqual([
      { path: 'broken.csproj', reason: 'unreadable' },
      { path: 'locked', reason: 'unreadable' },
    ])
    expect(report.capped).toBe(false)
  })

  it('caps the listed skips but keeps exact totals', async () => {
    const files: Record<string, string> = {}
    for (let i = 0; i < MAX_SKIPPED_LISTED + 5; i++) files[`d${String(i).padStart(3, '0')}/node_modules/x.txt`] = ''
    const { report } = await walk(memoryTree('r', files))
    expect(report.skipped).toHaveLength(MAX_SKIPPED_LISTED)
    expect(report.skippedCounts.ignored).toBe(MAX_SKIPPED_LISTED + 5)
  })
})

describe('trees', () => {
  it('refuses paths that escape the root', () => {
    expect(() => pathSegments('../etc/passwd')).toThrow(/escapes/)
    expect(pathSegments('./a//b/')).toEqual(['a', 'b'])
  })

  it('memoryTree lists implied folders and errors on a missing file', async () => {
    const t = memoryTree('r', { 'a/b/c.txt': 'hi', 'a/d.txt': 'yo' })
    expect(await t.list('')).toEqual([{ name: 'a', kind: 'dir' }])
    expect((await t.list('a')).sort((x, y) => x.name.localeCompare(y.name))).toEqual([{ name: 'b', kind: 'dir' }, { name: 'd.txt', kind: 'file' }])
    await expect(t.read('nope', 10)).rejects.toThrow(/no such file/)
    expect(await t.read('a/d.txt', 1)).toEqual({ size: 2 })
  })

  it('nodeFsTree maps paths under the root and skips non-regular entries', async () => {
    const calls: string[] = []
    const fakeFs: NodeFsLike = {
      readdir: async (p) => {
        calls.push(`readdir ${p}`)
        return [
          { name: 'src', isDirectory: () => true, isFile: () => false },
          { name: 'package.json', isDirectory: () => false, isFile: () => true },
          { name: 'link', isDirectory: () => false, isFile: () => false },
        ]
      },
      stat: async () => ({ size: 5 }),
      readFile: async (p) => { calls.push(`read ${p}`); return '{}' },
    }
    const t = nodeFsTree(fakeFs, '/repo/', 'repo')
    expect(await t.list('')).toEqual([{ name: 'src', kind: 'dir' }, { name: 'package.json', kind: 'file' }])
    expect(await t.read('src/package.json', 10)).toEqual({ size: 5, text: '{}' })
    expect(await t.read('src/package.json', 1)).toEqual({ size: 5 })
    expect(calls).toEqual(['readdir /repo', 'read /repo/src/package.json'])
  })

  it('nodeFsTree drops a byte-order mark, as the browser adapter does', async () => {
    const fakeFs: NodeFsLike = { readdir: async () => [], stat: async () => ({ size: 5 }), readFile: async () => '﻿{}' }
    expect(await nodeFsTree(fakeFs, '/repo', 'repo').read('package.json', 10)).toEqual({ size: 5, text: '{}' })
  })
})
