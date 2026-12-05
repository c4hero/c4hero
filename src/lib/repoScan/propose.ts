import type {
  ComposeServiceFact, DockerfileFact, ManifestFact, ProposedElement, ProposedKind,
  ProposedRelationship, ScanProposal, UnitFact,
} from './types'
import { baseName, dirOf, displayDir } from './paths'
import {
  DEV_TOOL_IMAGES, infraForDependency, infraForImage, infraIdsServing, normalizeImage, normalizePyName, runtimeForImage,
  type InfraDef,
} from './catalog'

// Facts → a container-level proposal. Deterministic: the same facts always
// give the same elements, keys and relationships, in the same order. Every
// element and relationship carries the manifest paths it came from.

const KIND_TAGS: Record<ProposedKind, string[]> = { container: [], datastore: ['Database'], queue: ['Queue'], external: [] }

const INFRA_VERB: Record<InfraDef['kind'], string> = {
  datastore: 'Reads from and writes to',
  queue: 'Sends and receives messages using',
  external: 'Uses',
}

interface Unit {
  dir: string
  ecosystem: UnitFact['ecosystem']
  facts: UnitFact[]
  element: ProposedElement
}

function mergedDeployable(all: { deployable?: boolean; weak?: boolean }[]): boolean | undefined {
  // A weak manifest (requirements.txt) only speaks when it is alone: beside a
  // pyproject.toml it lists that package's dependencies and decides nothing.
  const strong = all.filter((f) => !f.weak)
  const facts = strong.length ? strong : all
  if (facts.some((f) => f.deployable === true)) return true
  if (facts.some((f) => f.deployable === false)) return false
  return undefined
}

export function proposeFromFacts(facts: readonly ManifestFact[], systemName: string): ScanProposal {
  const elements: ProposedElement[] = []
  const byKey = new Map<string, ProposedElement>()
  const rels = new Map<string, ProposedRelationship>()

  const addElement = (el: ProposedElement): ProposedElement => {
    const existing = byKey.get(el.key)
    if (existing) return existing
    byKey.set(el.key, el)
    elements.push(el)
    return el
  }
  const addEvidence = (el: { evidence: string[] }, path: string) => { if (!el.evidence.includes(path)) el.evidence.push(path) }
  const addAlias = (el: ProposedElement, alias: string | undefined) => {
    if (alias && alias !== el.name && !el.aliases.includes(alias)) el.aliases.push(alias)
  }
  const relate = (sourceKey: string, destinationKey: string, description: string, evidence: string, technology?: string) => {
    if (sourceKey === destinationKey) return
    const key = `${sourceKey}->${destinationKey}`
    const existing = rels.get(key)
    if (existing) {
      addEvidence(existing, evidence)
      // A client-library edge is more specific than a compose depends_on one.
      if (technology && !existing.technology) { existing.technology = technology; existing.description = description }
      else if (technology && existing.technology && !existing.technology.split(', ').includes(technology)) existing.technology += `, ${technology}`
      return
    }
    rels.set(key, { key, sourceKey, destinationKey, description, technology, evidence: [evidence] })
  }

  // ── Units (packages / modules / projects), minus pure workspace roots ──
  const roots = new Set(facts.filter((f) => f.kind === 'workspaceRoot').map((f) => `${f.dir}|${f.ecosystem}`))
  const unitGroups = new Map<string, UnitFact[]>()
  for (const f of facts) {
    if (f.kind !== 'unit' || roots.has(`${f.dir}|${f.ecosystem}`)) continue
    const k = `${f.dir}|${f.ecosystem}`
    const g = unitGroups.get(k)
    if (g) g.push(f)
    else unitGroups.set(k, [f])
  }
  const units: Unit[] = []
  for (const group of unitGroups.values()) {
    const first = group[0]
    const name = group.find((f) => f.name)?.name ?? (first.dir ? baseName(first.dir) : systemName)
    const frameworks = group.find((f) => f.frameworks.length)?.frameworks ?? []
    const language = group.find((f) => f.language)?.language
    const deployable = mergedDeployable(group)
    const element = addElement({
      key: `unit:${displayDir(first.dir)}:${first.ecosystem}`,
      kind: 'container',
      name,
      technology: [language, ...frameworks].filter(Boolean).join(', ') || undefined,
      description: group.find((f) => f.description)?.description,
      path: displayDir(first.dir),
      tags: [],
      evidence: group.map((f) => f.source),
      suggested: deployable !== false,
      note: deployable !== false ? undefined
        : group.every((f) => f.weak) ? 'Only a requirements.txt, with no web framework — not selected by default'
        : 'Library package — not selected by default',
      aliases: [],
    })
    for (const f of group) addAlias(element, f.packageName)
    if (first.dir) addAlias(element, baseName(first.dir))
    units.push({ dir: first.dir, ecosystem: first.ecosystem, facts: group, element })
  }

  // ── Dockerfiles: a unit that ships as an image is deployable; a folder
  //    with only a Dockerfile is a container of its own ──
  const elementForDir = (dir: string) => units.find((u) => u.dir === dir)?.element ?? byKey.get(`docker:${displayDir(dir)}`)
  for (const f of facts.filter((x): x is DockerfileFact => x.kind === 'dockerfile')) {
    const unit = units.find((u) => u.dir === f.dir)
    if (unit) {
      addEvidence(unit.element, f.source)
      if (!unit.element.suggested) { unit.element.suggested = true; unit.element.note = undefined }
      continue
    }
    const el = addElement({
      key: `docker:${displayDir(f.dir)}`,
      kind: 'container',
      name: f.dir ? baseName(f.dir) : systemName,
      technology: f.baseImage ? runtimeForImage(f.baseImage) ?? normalizeImage(f.baseImage) : undefined,
      path: displayDir(f.dir),
      tags: [],
      evidence: [],
      suggested: true,
      aliases: [],
    })
    addEvidence(el, f.source)
  }

  // ── Compose services. Services with the same name across override files
  //    in one folder are one service. ──
  const services = new Map<string, ComposeServiceFact & { sources: string[] }>()
  for (const f of facts) {
    if (f.kind !== 'composeService') continue
    const k = `${dirOf(f.source)}|${f.name}`
    const prev = services.get(k)
    if (!prev) { services.set(k, { ...f, dependsOn: [...f.dependsOn], sources: [f.source] }); continue }
    prev.image ??= f.image
    prev.buildDir ??= f.buildDir
    prev.dependsOn = [...new Set([...prev.dependsOn, ...f.dependsOn])]
    if (!prev.sources.includes(f.source)) prev.sources.push(f.source)
  }
  const serviceElement = new Map<string, ProposedElement>() // `${composeDir}|${name}` → element
  const serviceInfra = new Map<string, string>()            // same key → infra id
  // How many compose services run each kind of infrastructure, to decide
  // whether a single one can stand in for a client library's target.
  const infraServices = new Map<string, string[]>()
  for (const [k, s] of services) {
    if (s.buildDir !== undefined || !s.image) continue
    const def = infraForImage(s.image)
    if (!def) continue
    infraServices.set(def.id, [...(infraServices.get(def.id) ?? []), k])
  }
  for (const [k, s] of services) {
    let el: ProposedElement | undefined
    if (s.buildDir !== undefined) {
      el = elementForDir(s.buildDir)
      if (el) {
        if (!el.suggested) { el.suggested = true; el.note = undefined }
      } else {
        el = addElement({
          key: `compose:${k}`,
          kind: 'container',
          name: s.name,
          technology: s.image ? runtimeForImage(s.image) : undefined,
          path: displayDir(s.buildDir),
          tags: [],
          evidence: [],
          suggested: true,
          aliases: [],
        })
      }
    } else if (s.image) {
      const def = infraForImage(s.image)
      const image = normalizeImage(s.image)
      if (def && def.kind !== 'external') {
        serviceInfra.set(k, def.id)
        const shared = (infraServices.get(def.id) ?? []).length > 1
        el = addElement({
          key: `compose:${k}`,
          kind: def.kind,
          name: shared ? `${def.label} (${s.name})` : def.label,
          technology: def.label,
          tags: [...KIND_TAGS[def.kind]],
          evidence: [],
          suggested: true,
          aliases: [],
        })
      } else {
        const devTool = DEV_TOOL_IMAGES.has(image)
        el = addElement({
          key: `compose:${k}`,
          kind: 'container',
          name: s.name,
          technology: runtimeForImage(s.image) ?? image,
          tags: [],
          evidence: [],
          suggested: !devTool,
          note: devTool ? 'Developer tool image — not selected by default' : undefined,
          aliases: [],
        })
      }
    }
    if (!el) continue
    for (const src of s.sources) addEvidence(el, src)
    addAlias(el, s.name)
    serviceElement.set(k, el)
  }
  for (const [k, s] of services) {
    const from = serviceElement.get(k)
    if (!from) continue
    const composeDir = k.slice(0, k.indexOf('|'))
    for (const dep of s.dependsOn) {
      const to = serviceElement.get(`${composeDir}|${dep}`)
      if (to) relate(from.key, to.key, 'Uses', s.sources[0])
    }
  }

  // ── Client library → infrastructure ──
  for (const unit of units) {
    // The compose services this unit is built into, to prefer the instance
    // its service actually depends on.
    const ownServices = [...serviceElement.entries()].filter(([, el]) => el === unit.element).map(([k]) => k)
    for (const f of unit.facts) {
      for (const dep of f.dependencies) {
        const def = infraForDependency(f.ecosystem, dep)
        if (!def) continue
        let targetKey: string | undefined
        // The compose services it can be talking to: its own kind first, else
        // a wire-compatible one (a Kafka client against a Redpanda service).
        const candidates = infraIdsServing(def.id).map((id) => infraServices.get(id) ?? []).find((c) => c.length) ?? []
        const dependedOn = candidates.filter((c) => ownServices.some((o) => {
          const svc = services.get(o)
          return !!svc && dirOf(svc.source) === c.slice(0, c.indexOf('|')) && svc.dependsOn.includes(c.slice(c.indexOf('|') + 1))
        }))
        if (dependedOn.length === 1) targetKey = serviceElement.get(dependedOn[0])?.key
        else if (candidates.length === 1) targetKey = serviceElement.get(candidates[0])?.key
        if (!targetKey) {
          const el = addElement({
            key: `infra:${def.id}`,
            kind: def.kind,
            name: def.label,
            technology: def.kind === 'external' ? undefined : def.label,
            tags: [...KIND_TAGS[def.kind]],
            evidence: [],
            suggested: true,
            aliases: [],
          })
          addEvidence(el, f.source)
          targetKey = el.key
        }
        relate(unit.element.key, targetKey, INFRA_VERB[def.kind], f.source, dep)
      }
    }
  }

  // ── Workspace-internal dependencies (package → package in this repo) ──
  const depKey = (eco: UnitFact['ecosystem'], name: string) => (eco === 'python' ? normalizePyName(name) : eco === 'dotnet' ? name.toLowerCase() : name)
  for (const unit of units) {
    for (const f of unit.facts) {
      for (const other of units) {
        if (other === unit) continue
        const viaDep = other.ecosystem === unit.ecosystem && other.facts.some((o) => o.packageName
          && f.dependencies.some((d) => depKey(f.ecosystem, d) === depKey(o.ecosystem, o.packageName!)))
        const viaRef = f.localRefs.some((r) => r === other.dir || other.facts.some((o) => o.source === r)
          || (f.ecosystem === 'java' && other.ecosystem === 'java' && other.dir.endsWith(`/${r}`)))
        if (viaDep || viaRef) relate(unit.element.key, other.element.key, 'Uses', f.source)
      }
    }
  }

  // ── Names must be unique in a model: disambiguate collisions, including
  //    with the system itself (a single-package repo names both) ──
  const seen = new Map<string, number>([[systemName.toLowerCase(), 1]])
  for (const el of elements) seen.set(el.name.toLowerCase(), (seen.get(el.name.toLowerCase()) ?? 0) + 1)
  for (const el of elements) {
    if ((seen.get(el.name.toLowerCase()) ?? 0) < 2) continue
    const hint = el.path && el.path !== '.' ? el.path : el.technology?.split(', ').pop() ?? el.kind
    if (!el.aliases.includes(el.name)) el.aliases.push(el.name)
    el.name = `${el.name} (${hint})`
  }
  // Two units in one folder (say a Node and a Python manifest) share the path
  // hint: tell them apart by technology, then by position.
  const taken = new Set<string>([systemName.toLowerCase()])
  for (const el of elements) {
    let name = el.name
    const tech = el.technology?.split(', ').pop()
    if (taken.has(name.toLowerCase()) && tech) name = `${el.name} (${tech})`
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${el.name} (${n})`
    el.name = name
    taken.add(name.toLowerCase())
  }

  return { systemName, elements, relationships: [...rels.values()] }
}
