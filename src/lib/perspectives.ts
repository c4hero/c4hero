import type { DeploymentNode, Perspective, Workspace } from '@/types/model'

/** Suggested perspective names shown as quick-picks in the inspector when adding
 *  a new perspective, matching common Structurizr / C4 architectural viewpoints. */
export const COMMON_PERSPECTIVE_NAMES = [
  'Security',
  'Performance',
  'Reliability',
  'Cost',
  'Data',
  'Availability',
  'Compliance',
  'Observability',
] as const

const WELL_KNOWN_COLORS: Record<string, string> = {
  security: '#f87171',
  privacy: '#fb7185',
  compliance: '#f472b6',
  performance: '#fbbf24',
  latency: '#f59e0b',
  cost: '#34d399',
  sustainability: '#4ade80',
  reliability: '#60a5fa',
  availability: '#38bdf8',
  resilience: '#818cf8',
  data: '#a78bfa',
  observability: '#2dd4bf',
  operations: '#22d3ee',
}

/** Deterministic accent colour for a perspective name. Common architectural
 *  perspectives get curated high-contrast colours; custom names hash cleanly
 *  to a legible HSL swatch so every lens stays visually distinct. */
export function perspectiveColor(name: string): string {
  const key = name.trim().toLowerCase()
  // Own keys only: a perspective can be named `constructor` or `toString`,
  // and a plain lookup would return the inherited function for those.
  if (Object.hasOwn(WELL_KNOWN_COLORS, key)) return WELL_KNOWN_COLORS[key]
  let h = 2166136261
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  const hue = Math.abs(h) % 360
  return `hsl(${hue}, 68%, 62%)`
}

/** Case-insensitive lookup matching Structurizr's uniqueness-by-name rule. */
export function findPerspective(
  perspectives: readonly Perspective[] | undefined,
  name: string | null | undefined,
): Perspective | undefined {
  if (!perspectives || !name) return undefined
  const needle = name.trim().toLowerCase()
  if (!needle) return undefined
  return perspectives.find((p) => p.name.trim().toLowerCase() === needle)
}

/** Trim fields, drop blank names, and deduplicate by name (case-insensitive,
 *  last entry wins — matching Structurizr's map semantics). Returns undefined
 *  when empty so elements without perspectives keep a clean model shape. */
export function normalizePerspectives(
  list: readonly Perspective[] | undefined,
): Perspective[] | undefined {
  if (!list || list.length === 0) return undefined
  const order: string[] = []
  const byKey = new Map<string, Perspective>()
  for (const raw of list) {
    const name = raw.name.trim()
    if (!name) continue
    const description = raw.description.trim()
    if (!description) continue
    const value = raw.value?.trim() || undefined
    const key = name.toLowerCase()
    if (!byKey.has(key)) order.push(key)
    byKey.set(key, value !== undefined ? { name, description, value } : { name, description })
  }
  if (order.length === 0) return undefined
  return order.map((k) => byKey.get(k)!)
}

export function perspectivesEqual(
  a: readonly Perspective[] | undefined,
  b: readonly Perspective[] | undefined,
): boolean {
  const la = a ?? []
  const lb = b ?? []
  if (la.length !== lb.length) return false
  for (let i = 0; i < la.length; i++) {
    if (la[i].name !== lb[i].name || la[i].description !== lb[i].description || la[i].value !== lb[i].value) {
      return false
    }
  }
  return true
}

/** Upsert a perspective by case-insensitive name, preserving declaration order. */
export function upsertPerspective(
  list: readonly Perspective[] | undefined,
  next: Perspective,
): Perspective[] | undefined {
  const name = next.name.trim()
  if (!name) return normalizePerspectives(list)
  const key = name.toLowerCase()
  const existing = list ?? []
  const idx = existing.findIndex((p) => p.name.trim().toLowerCase() === key)
  const updated = idx >= 0
    ? existing.map((p, i) => (i === idx ? next : p))
    : [...existing, next]
  return normalizePerspectives(updated)
}

/** Collect every distinct perspective name present anywhere in a workspace
 *  (elements, deployment topology, and relationships), sorted alphabetically.
 *  Preserves the first-seen casing for each case-insensitive name. */
export function workspacePerspectiveNames(workspace: Workspace | null): string[] {
  if (!workspace) return []
  const byLower = new Map<string, string>()
  const add = (perspectives?: readonly Perspective[]) => {
    if (!perspectives) return
    for (const p of perspectives) {
      const name = p.name.trim()
      if (!name) continue
      const key = name.toLowerCase()
      if (!byLower.has(key)) byLower.set(key, name)
    }
  }
  for (const person of workspace.model.people) add(person.perspectives)
  for (const sys of workspace.model.softwareSystems) {
    add(sys.perspectives)
    for (const c of sys.containers) {
      add(c.perspectives)
      for (const comp of c.components) add(comp.perspectives)
    }
  }
  for (const rel of workspace.model.relationships) add(rel.perspectives)
  const walkNode = (node: DeploymentNode) => {
    add(node.perspectives)
    for (const infra of node.infrastructureNodes) add(infra.perspectives)
    for (const ci of node.containerInstances) add(ci.perspectives)
    for (const si of node.softwareSystemInstances) add(si.perspectives)
    for (const child of node.children) walkNode(child)
  }
  for (const env of workspace.model.deploymentEnvironments ?? []) {
    for (const dn of env.deploymentNodes) walkNode(dn)
  }
  return Array.from(byLower.values()).sort((a, b) => a.localeCompare(b))
}

/** Short label shown directly on canvas nodes/edges when a Perspective Lens is active. */
export function perspectiveBadgeText(p: Perspective, maxChars = 64): string {
  const primary = p.value?.trim() || p.description.trim()
  if (primary.length <= maxChars) return primary
  return `${primary.slice(0, maxChars - 1).trimEnd()}…`
}
