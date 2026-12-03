import type { Workspace, Container, SoftwareSystem } from '@/types/model'
import type { ProposedElement, ProposedRelationship, ScanProposal } from './types'
import { CODE_PATH_PROPERTY } from './codePath'

// Merge a proposal into an existing model: find the elements it already has
// (by recorded code location, then by name, then — for infrastructure — by
// technology) so the review proposes only what is new. One-to-one: an
// existing element is claimed by at most one proposal.

export interface ExistingRef {
  id: string
  name: string
  by: 'path' | 'name' | 'technology'
  /** The element's current code location, if it has one. */
  path?: string
}

export interface MatchedElement extends ProposedElement { existing?: ExistingRef }
export interface MatchedRelationship extends ProposedRelationship { existing: boolean }

export type SystemTarget = { mode: 'auto' } | { mode: 'new' } | { mode: 'existing'; id: string }

export interface MatchedProposal {
  systemName: string
  /** The existing software system the containers go into; absent = a new one. */
  system?: { id: string; name: string; by: 'path' | 'name' | 'chosen' }
  elements: MatchedElement[]
  relationships: MatchedRelationship[]
}

export function normalizeName(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '')
}

/** Internal software systems a scan can add containers to. */
export function systemCandidates(ws: Workspace | null): { id: string; name: string }[] {
  return (ws?.model.softwareSystems ?? [])
    .filter((s) => s.location !== 'External')
    .map((s) => ({ id: s.id, name: s.name }))
}

function pickSystem(p: ScanProposal, ws: Workspace, target: SystemTarget): MatchedProposal['system'] {
  const internal = ws.model.softwareSystems.filter((s) => s.location !== 'External')
  if (target.mode === 'new') return undefined
  if (target.mode === 'existing') {
    const s = internal.find((x) => x.id === target.id)
    return s ? { id: s.id, name: s.name, by: 'chosen' } : undefined
  }
  // A system whose containers already record paths from this scan was
  // probably made by an earlier scan of the same repository.
  // The repository root (`.`) is every repo's path, so it can't tell them apart.
  const paths = new Set(p.elements.map((e) => e.path).filter((x) => x && x !== '.'))
  let best: SoftwareSystem | undefined, bestCount = 0
  for (const s of internal) {
    const n = s.containers.filter((c) => paths.has(c.properties[CODE_PATH_PROPERTY])).length
    if (n > bestCount) { best = s; bestCount = n }
  }
  if (best) return { id: best.id, name: best.name, by: 'path' }
  const want = normalizeName(p.systemName)
  const byName = internal.find((s) => normalizeName(s.name) === want)
  return byName ? { id: byName.id, name: byName.name, by: 'name' } : undefined
}

export function matchProposal(p: ScanProposal, ws: Workspace | null, target: SystemTarget = { mode: 'auto' }): MatchedProposal {
  if (!ws) {
    return { systemName: p.systemName, elements: p.elements.map((e) => ({ ...e })), relationships: p.relationships.map((r) => ({ ...r, existing: false })) }
  }
  const system = pickSystem(p, ws, target)
  const containers: Container[] = system ? ws.model.softwareSystems.find((s) => s.id === system.id)?.containers ?? [] : []
  const claimed = new Set<string>()
  const ref = (el: { id: string; name: string; properties: Record<string, string> }, by: ExistingRef['by']): ExistingRef => {
    claimed.add(el.id)
    return { id: el.id, name: el.name, by, path: el.properties[CODE_PATH_PROPERTY] }
  }

  const elements: MatchedElement[] = p.elements.map((e) => ({ ...e }))
  const names = (e: ProposedElement) => new Set([e.name, ...e.aliases].map(normalizeName).filter(Boolean))
  // Pass 1 — code location, the strongest signal, before any name can claim.
  for (const e of elements) {
    if (e.kind === 'external' || !e.path) continue
    const c = containers.find((x) => !claimed.has(x.id) && x.properties[CODE_PATH_PROPERTY] === e.path)
    if (c) e.existing = ref(c, 'path')
  }
  // Pass 2 — name (or an alias: package name, folder, compose service).
  for (const e of elements) {
    if (e.existing) continue
    const want = names(e)
    if (e.kind === 'external') {
      const s = ws.model.softwareSystems.find((x) => !claimed.has(x.id) && want.has(normalizeName(x.name)))
      if (s) e.existing = ref(s, 'name')
      continue
    }
    const c = containers.find((x) => !claimed.has(x.id) && want.has(normalizeName(x.name)))
    if (c) e.existing = ref(c, 'name')
  }
  // Pass 3 — infrastructure by technology: "Orders DB (PostgreSQL)" is the
  // PostgreSQL the scan found, when it is the only one.
  for (const e of elements) {
    if (e.existing || (e.kind !== 'datastore' && e.kind !== 'queue') || !e.technology) continue
    const tech = normalizeName(e.technology)
    const hits = containers.filter((x) => !claimed.has(x.id) && x.technology && normalizeName(x.technology).includes(tech))
    if (hits.length === 1) e.existing = ref(hits[0], 'technology')
  }

  const idOf = new Map(elements.filter((e) => e.existing).map((e) => [e.key, e.existing!.id]))
  const relationships: MatchedRelationship[] = p.relationships.map((r) => {
    const s = idOf.get(r.sourceKey), d = idOf.get(r.destinationKey)
    const existing = !!s && !!d && ws.model.relationships.some((x) => x.sourceId === s && x.destinationId === d)
    return { ...r, existing }
  })
  return { systemName: p.systemName, system, elements, relationships }
}
