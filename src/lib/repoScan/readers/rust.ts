import type { ManifestReader } from '../types'
import { dirOf, resolvePath } from '../paths'
import { detectFrameworks } from '../catalog'
import { parseToml, tomlString, tomlTable, type TomlTable } from '../parse/toml'

export const cargoReader: ManifestReader = {
  id: 'Cargo.toml',
  matches: (f) => f === 'Cargo.toml',
  read(path, text) {
    const t = parseToml(text)
    const dir = dirOf(path)
    const pkg = tomlTable(t, 'package')
    if (!pkg) {
      return tomlTable(t, 'workspace') ? [{ kind: 'workspaceRoot', source: path, dir, ecosystem: 'rust' }] : []
    }
    const name = tomlString(pkg.name)
    const deps: string[] = []
    const localRefs: string[] = []
    const depTable = tomlTable(t, 'dependencies') ?? {}
    for (const [key, spec] of Object.entries(depTable)) {
      // `alias = { package = "real-name" }` depends on real-name.
      const specTable = spec && typeof spec === 'object' && !Array.isArray(spec) ? spec as TomlTable : undefined
      deps.push(tomlString(specTable?.package) ?? key)
      const local = tomlString(specTable?.path)
      if (local) { const r = resolvePath(dir, local); if (r !== null) localRefs.push(r) }
    }
    const hasBin = Array.isArray(t.bin) || tomlTable(t, 'bin') !== undefined
    const isLib = tomlTable(t, 'lib') !== undefined
    return [{
      kind: 'unit', source: path, dir, ecosystem: 'rust',
      name, packageName: name,
      description: tomlString(pkg.description),
      language: 'Rust',
      frameworks: detectFrameworks('rust', deps),
      dependencies: deps,
      localRefs,
      deployable: hasBin ? true : isLib ? false : undefined,
    }]
  },
}
