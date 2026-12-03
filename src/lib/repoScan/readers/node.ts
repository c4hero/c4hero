import type { ManifestFact, ManifestReader } from '../types'
import { dirOf } from '../paths'
import { detectFrameworks } from '../catalog'

function isObj(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

function keys(v: unknown): string[] {
  return isObj(v) ? Object.keys(v) : []
}

/** `@acme/web` → `web`. */
export function stripScope(name: string): string {
  return name.replace(/^@[^/]+\//, '')
}

export const packageJsonReader: ManifestReader = {
  id: 'package.json',
  matches: (f) => f === 'package.json',
  read(path, text) {
    const pkg: unknown = JSON.parse(text)
    if (!isObj(pkg)) return []
    const dir = dirOf(path)
    const facts: ManifestFact[] = []
    // npm/yarn workspaces (`["packages/*"]` or `{ packages: [...] }`): the
    // root groups other packages and is not a unit of its own.
    if (Array.isArray(pkg.workspaces) || isObj(pkg.workspaces)) {
      facts.push({ kind: 'workspaceRoot', source: path, dir, ecosystem: 'node' })
      return facts
    }
    const deps = [...keys(pkg.dependencies), ...keys(pkg.optionalDependencies)]
    const allDeps = [...deps, ...keys(pkg.devDependencies), ...keys(pkg.peerDependencies)]
    const scripts = isObj(pkg.scripts) ? pkg.scripts : {}
    const name = typeof pkg.name === 'string' && pkg.name.trim() ? pkg.name.trim() : undefined
    // Frameworks come from runtime deps, but a bundled front end often keeps
    // its UI library in devDependencies — fall back to those.
    const runtimeFrameworks = detectFrameworks('node', deps)
    const frameworks = runtimeFrameworks.length ? runtimeFrameworks : detectFrameworks('node', allDeps)
    // A UI library lists React as a peer/dev dependency; only a runtime
    // framework, a start/dev script or a bin says the package runs.
    const runs = typeof scripts.start === 'string' || typeof scripts.dev === 'string' || typeof scripts.serve === 'string'
      || pkg.bin !== undefined || runtimeFrameworks.length > 0
    facts.push({
      kind: 'unit', source: path, dir, ecosystem: 'node',
      name: name ? stripScope(name) : undefined,
      packageName: name,
      description: typeof pkg.description === 'string' && pkg.description.trim() ? pkg.description.trim() : undefined,
      language: allDeps.includes('typescript') || typeof pkg.types === 'string' ? 'TypeScript' : 'JavaScript',
      frameworks,
      dependencies: deps,
      localRefs: [],
      deployable: runs ? true : false,
    })
    return facts
  },
}

export const pnpmWorkspaceReader: ManifestReader = {
  id: 'pnpm-workspace.yaml',
  matches: (f) => f === 'pnpm-workspace.yaml',
  read: (path) => [{ kind: 'workspaceRoot', source: path, dir: dirOf(path), ecosystem: 'node' }],
}
