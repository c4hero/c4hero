// Text helpers for the welcome screens, kept out of component modules so
// React Fast Refresh only sees component exports.

/** "api-gateway.dsl" -> "api gateway" */
export function workspaceLabel(name: string): string {
  return name.replace(/\.dsl$/i, '').replace(/[-_]+/g, ' ')
}

export function relativeTime(timestamp: number): string {
  const diff = Date.now() - timestamp
  const minute = 60 * 1000
  const hour = 60 * minute
  const day = 24 * hour
  if (diff < hour) return 'just now'
  if (diff < day) return `${Math.max(1, Math.round(diff / hour))}h ago`
  return `${Math.max(1, Math.round(diff / day))}d ago`
}

export function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

/** C4 element types whose canvas colour a welcome-screen icon or chip uses. */
export type ElementKind = 'system' | 'container' | 'component' | 'person' | 'external' | 'infra'

/** The element colour that stands for a workspace scope. */
export function scopeKind(scope?: string): ElementKind {
  if (scope === 'softwaresystem') return 'system'
  if (scope === 'landscape') return 'infra'
  return 'external'
}
