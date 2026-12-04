import type { StateCreator } from 'zustand'
import type { WorkspaceState } from '../workspace-types'
import { pushUndoSnapshot } from '../internals'
import { forEachElementHelper, renameTagInRules, syncRuleViews } from '../workspace-helpers'
import { BUILTIN_TAGS } from '../builtin-tags'

export type TagStyleSlice = Pick<WorkspaceState,
  | 'updateElementStyle' | 'removeElementStyle'
  | 'updateRelationshipStyle' | 'removeRelationshipStyle'
  | 'renameTag' | 'removeTagGlobal'
>

export const createTagStyleSlice: StateCreator<
  WorkspaceState,
  [['zustand/immer', never]],
  [],
  TagStyleSlice
> = (set) => ({
  updateElementStyle: (style) => set((s) => {
    if (!s.workspace) return
    const styles = s.workspace.views.configuration.styles.elements
    const idx = styles.findIndex((es) => es.tag === style.tag)
    if (idx >= 0) {
      // No-op guard: if every incoming field already matches, skip the undo push
      const existing = styles[idx]
      const keys = Object.keys(style) as (keyof typeof style)[]
      const changed = keys.some(k => k !== 'tag' && style[k] !== existing[k])
      if (!changed) return
      pushUndoSnapshot(s)
      styles[idx] = { ...existing, ...style }
    } else {
      pushUndoSnapshot(s)
      styles.push(style)
    }
  }),

  removeElementStyle: (tag) => set((s) => {
    // Built-in tag styles CAN be removed — the theme provides the fallback.
    if (!s.workspace) return
    const styles = s.workspace.views.configuration.styles.elements
    if (!styles.some((es) => es.tag === tag)) return
    pushUndoSnapshot(s)
    s.workspace.views.configuration.styles.elements = styles.filter((es) => es.tag !== tag)
  }),

  // Find-or-create by tag, merge the patch, one undo snapshot per call that
  // changes something. A DSL can hold several blocks for one tag; they merge
  // with later blocks winning (see lib/relationshipStyles), so the patch goes
  // on the last block, the one that wins, and the no-op guard compares against
  // the merged style the editor shows.
  updateRelationshipStyle: (style) => set((s) => {
    if (!s.workspace) return
    const styles = s.workspace.views.configuration.styles.relationships
    const idx = styles.findLastIndex((rs) => rs.tag === style.tag)
    if (idx >= 0) {
      const blocks = styles.filter((rs) => rs.tag === style.tag)
      const merged = Object.assign({}, ...blocks) as typeof style
      const keys = (Object.keys(style) as (keyof typeof style)[]).filter((k) => k !== 'tag')
      const changed = keys.some((k) => style[k] !== merged[k])
      if (!changed) return
      pushUndoSnapshot(s)
      styles[idx] = { ...styles[idx], ...style }
      // Unsetting a property has to clear it in the earlier blocks too, or
      // their value would show through again.
      for (const key of keys) {
        if (style[key] !== undefined) continue
        for (const block of styles) if (block.tag === style.tag) delete block[key]
      }
    } else {
      pushUndoSnapshot(s)
      styles.push(style)
    }
  }),

  // Clears every block for the tag: the editor shows them as one merged row,
  // so leaving an earlier block behind would keep the row styled.
  removeRelationshipStyle: (tag) => set((s) => {
    if (!s.workspace) return
    const styles = s.workspace.views.configuration.styles.relationships
    if (!styles.some((rs) => rs.tag === tag)) return
    pushUndoSnapshot(s)
    s.workspace.views.configuration.styles.relationships = styles.filter((rs) => rs.tag !== tag)
  }),

  renameTag: (oldTag, newTag) => set((s) => {
    if (!newTag.trim() || oldTag === newTag) return
    if (BUILTIN_TAGS.has(oldTag)) return // Built-in tags cannot be renamed
    if (BUILTIN_TAGS.has(newTag.trim())) return // Cannot rename a custom tag to a built-in name
    if (!s.workspace) return
    const ws = s.workspace
    // Quick existence check before doing any mutation
    let exists = ws.views.configuration.styles.elements.some(es => es.tag === oldTag)
      || ws.views.configuration.styles.relationships.some(rs => rs.tag === oldTag)
      || ws.model.relationships.some(r => r.tags.includes(oldTag))
    if (!exists) forEachElementHelper(ws, (el) => { if (el.tags.includes(oldTag)) { exists = true; return true } })
    if (!exists) return
    pushUndoSnapshot(s)
    forEachElementHelper(ws, (el) => { el.tags = el.tags.map(t => t === oldTag ? newTag : t) })
    for (const rel of ws.model.relationships) { rel.tags = rel.tags.map(t => t === oldTag ? newTag : t) }
    // A DSL can hold several style blocks for one tag; rename every one, or the
    // blocks left behind (the later ones win the cascade) stop applying.
    for (const es of ws.views.configuration.styles.elements) { if (es.tag === oldTag) es.tag = newTag }
    for (const rs of ws.views.configuration.styles.relationships) { if (rs.tag === oldTag) rs.tag = newTag }
    s.activeTagFilter = s.activeTagFilter.map((t) => (t === oldTag ? newTag : t))
    // A rule testing the tag follows it, so the view keeps what it shows (TEA-326).
    renameTagInRules(ws, oldTag, newTag)
    syncRuleViews(ws)
  }),

  removeTagGlobal: (tag) => set((s) => {
    if (BUILTIN_TAGS.has(tag)) return // Built-in tags cannot be removed
    if (!s.workspace) return
    const ws = s.workspace
    let exists = ws.views.configuration.styles.elements.some(es => es.tag === tag)
      || ws.views.configuration.styles.relationships.some(rs => rs.tag === tag)
      || ws.model.relationships.some(r => r.tags.includes(tag))
    if (!exists) forEachElementHelper(ws, (el) => { if (el.tags.includes(tag)) { exists = true; return true } })
    if (!exists) return
    pushUndoSnapshot(s)
    forEachElementHelper(ws, (el) => { el.tags = el.tags.filter(t => t !== tag) })
    for (const rel of ws.model.relationships) { rel.tags = rel.tags.filter(t => t !== tag) }
    ws.views.configuration.styles.elements = ws.views.configuration.styles.elements.filter(es => es.tag !== tag)
    ws.views.configuration.styles.relationships = ws.views.configuration.styles.relationships.filter(rs => rs.tag !== tag)
    s.activeTagFilter = s.activeTagFilter.filter((t) => t !== tag)
    syncRuleViews(ws)
  }),
})
