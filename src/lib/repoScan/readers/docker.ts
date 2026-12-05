import type { ManifestFact, ManifestReader } from '../types'
import { dirOf, resolvePath } from '../paths'
import { parseYaml, yamlMap, yamlNames, yamlString } from '../parse/yaml'

export const dockerfileReader: ManifestReader = {
  id: 'Dockerfile',
  matches: (f) => f === 'Dockerfile' || /^Dockerfile\.[\w.-]+$/.test(f) || /\.dockerfile$/i.test(f),
  read(path, text) {
    // The final stage's base is the runtime; earlier stages only build.
    // `FROM builder` (a stage name) is followed back to that stage's base.
    const stages = new Map<string, string>()
    let base: string | undefined
    for (const raw of text.split(/\r?\n/)) {
      const m = /^\s*FROM\s+(?:--platform=\S+\s+)?(\S+)(?:\s+AS\s+(\S+))?/i.exec(raw)
      if (!m) continue
      const image = stages.get(m[1].toLowerCase()) ?? m[1]
      if (m[2]) stages.set(m[2].toLowerCase(), image)
      base = image
    }
    return [{ kind: 'dockerfile', source: path, dir: dirOf(path), baseImage: base && base !== 'scratch' ? base : undefined }]
  },
}

const COMPOSE_FILE = /^(docker-)?compose(\.[\w-]+)?\.ya?ml$/

export const composeReader: ManifestReader = {
  id: 'docker-compose',
  matches: (f) => COMPOSE_FILE.test(f),
  read(path, text) {
    const doc = yamlMap(parseYaml(text))
    const services = yamlMap(doc?.services)
    if (!services) return []
    const dir = dirOf(path)
    const facts: ManifestFact[] = []
    for (const [name, raw] of Object.entries(services)) {
      const svc = yamlMap(raw) ?? {}
      const build = svc.build
      // A `build:` mapping without `context` builds the compose file's own folder.
      const context = yamlString(build) ?? (yamlMap(build) ? yamlString(yamlMap(build)?.context) ?? '.' : undefined)
      const buildDir = context !== undefined ? resolvePath(dir, context) ?? undefined : undefined
      // `links: [db:database]` → the service name is before the colon.
      const links = yamlNames(svc.links).map((l) => l.split(':')[0])
      facts.push({
        kind: 'composeService', source: path, name,
        image: yamlString(svc.image),
        buildDir,
        dependsOn: [...new Set([...yamlNames(svc.depends_on), ...links])],
      })
    }
    return facts
  },
}
