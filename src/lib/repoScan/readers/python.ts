import type { ManifestReader } from '../types'
import { dirOf } from '../paths'
import { detectFrameworks, normalizePyName } from '../catalog'
import { parseToml, tomlString, tomlTable } from '../parse/toml'

/** The distribution name at the start of a PEP 508 requirement
 *  (`fastapi[all]>=0.110; python_version>"3.8"` → `fastapi`). */
export function requirementName(spec: string): string | undefined {
  const m = /^\s*([A-Za-z0-9][A-Za-z0-9._-]*)/.exec(spec)
  return m ? normalizePyName(m[1]) : undefined
}

function unit(path: string, name: string | undefined, description: string | undefined, deps: string[], deployable: boolean | undefined, weak?: true) {
  const frameworks = detectFrameworks('python', deps)
  return {
    kind: 'unit' as const, source: path, dir: dirOf(path), ecosystem: 'python' as const,
    name, packageName: name ? normalizePyName(name) : undefined,
    description, language: 'Python', frameworks,
    dependencies: deps, localRefs: [],
    deployable: deployable || frameworks.length > 0 ? true : deployable,
    ...(weak && { weak }),
  }
}

export const pyprojectReader: ManifestReader = {
  id: 'pyproject.toml',
  matches: (f) => f === 'pyproject.toml',
  read(path, text) {
    const t = parseToml(text)
    const project = tomlTable(t, 'project')
    const poetry = tomlTable(t, 'tool', 'poetry')
    if (!project && !poetry) return []
    const deps: string[] = []
    if (Array.isArray(project?.dependencies)) {
      for (const d of project.dependencies) { const n = typeof d === 'string' ? requirementName(d) : undefined; if (n) deps.push(n) }
    }
    for (const k of Object.keys(tomlTable(poetry, 'dependencies') ?? {})) if (k.toLowerCase() !== 'python') deps.push(normalizePyName(k))
    const scripts = tomlTable(project, 'scripts') ?? tomlTable(poetry, 'scripts')
    return [unit(
      path,
      tomlString(project?.name) ?? tomlString(poetry?.name),
      tomlString(project?.description) ?? tomlString(poetry?.description),
      [...new Set(deps)],
      scripts && Object.keys(scripts).length ? true : undefined,
    )]
  },
}

export const requirementsReader: ManifestReader = {
  id: 'requirements.txt',
  // Only the runtime file — requirements-dev.txt / -test.txt are not architecture.
  matches: (f) => f === 'requirements.txt',
  read(path, text) {
    const deps: string[] = []
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.replace(/\s#.*$/, '').trim()
      if (!line || line.startsWith('#') || line.startsWith('-') || /^[a-z+]+:\/\//i.test(line)) continue
      const n = requirementName(line)
      if (n) deps.push(n)
    }
    // A requirements.txt is not a package: docs/, tools/ and ci/ folders keep
    // one too. On its own it is proposed but not ticked, unless it names a web
    // framework; beside another Python manifest it decides nothing (`weak`).
    return [unit(path, undefined, undefined, [...new Set(deps)], false, true)]
  },
}
