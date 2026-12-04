import { useMemo, useState } from 'react'
import { Plus, Snowflake, X } from 'lucide-react'
import { useWorkspaceStore } from '@/store/workspace'
import type { View, Workspace } from '@/types/model'
import { evaluateRule, hasViewRules, isExpression, ruleContext, ruleText } from '@/lib/dsl/viewRules'
import { wildcardElements } from '@/lib/dsl/wildcard'

/** A rule that would bring in more elements than this asks first. */
const LARGE_RULE = 150

interface RuleChip {
  /** The rule as written (`*` for `include *`). */
  raw: string
  exclude: boolean
  /** Elements it selects in this view now; null when c4hero cannot evaluate it. */
  count: number | null
}

function ruleChips(ws: Workspace, view: View): RuleChip[] {
  const chips: RuleChip[] = []
  // One context serves every rule of the view.
  const ctx = ruleContext(ws.model)
  if (view.includeAll) chips.push({ raw: '*', exclude: false, count: wildcardElements(ws.model, view).length })
  for (const raw of view.includeRules ?? []) chips.push({ raw, exclude: false, count: evaluateRule(ws.model, view, raw, ctx)?.length ?? null })
  for (const raw of view.excludeRules ?? []) chips.push({ raw, exclude: true, count: evaluateRule(ws.model, view, raw, ctx)?.length ?? null })
  return chips
}

/** Expressions worth suggesting for this model: one per tag, technology and type. */
function suggestions(ws: Workspace): string[] {
  const tags = new Set<string>()
  const technologies = new Set<string>()
  const visit = (e: { tags: string[]; technology?: string }) => {
    for (const t of e.tags) tags.add(t)
    if (e.technology) technologies.add(e.technology)
  }
  for (const p of ws.model.people) visit(p)
  for (const s of ws.model.softwareSystems) {
    visit(s)
    for (const c of s.containers) {
      visit(c)
      for (const comp of c.components) visit(comp)
    }
  }
  return [
    ...['Person', 'SoftwareSystem', 'Container', 'Component'].map(t => `element.type==${t}`),
    ...[...tags].sort().map(t => `element.tag==${t}`),
    ...[...technologies].sort().map(t => `element.technology==${t}`),
  ]
}

/**
 * The rules of the active view (TEA-326): `include *` and include
 * expressions, each with how many elements it selects now, and a field to
 * add one. Elements a rule selects join the view as the model changes;
 * Freeze turns the rules into the list they select today.
 */
export default function ViewRules({ view, startAdding = false, onCancel }: {
  view: View
  /** Open with the field to add a rule showing. */
  startAdding?: boolean
  /** Called when the field is closed, with or without adding a rule. */
  onCancel?: () => void
}) {
  const workspace = useWorkspaceStore((s) => s.workspace)
  const addViewRule = useWorkspaceStore((s) => s.addViewRule)
  const removeViewRule = useWorkspaceStore((s) => s.removeViewRule)
  const freezeViewRules = useWorkspaceStore((s) => s.freezeViewRules)
  const [draft, setDraft] = useState('')
  const [confirmLarge, setConfirmLarge] = useState<string | null>(null)
  const [adding, setAdding] = useState(startAdding)
  const chips = useMemo(() => (workspace ? ruleChips(workspace, view) : []), [workspace, view])
  const options = useMemo(() => (workspace ? suggestions(workspace) : []), [workspace])
  if (!workspace) return null

  const text = ruleText(draft.trim())
  const preview = text && isExpression(text) ? evaluateRule(workspace.model, view, text) : undefined
  const valid = !!text && isExpression(text) && !text.includes('"')
  const problem = !text ? null
    : !isExpression(text) ? 'Not an expression, e.g. element.tag==Database'
    : text.includes('"') ? 'A rule cannot contain a double quote'
    : preview === null ? 'c4hero cannot evaluate this one: it is kept and saved as written'
    : null

  const add = () => {
    if (!valid) return
    if ((preview?.length ?? 0) > LARGE_RULE && confirmLarge !== text) { setConfirmLarge(text); return }
    addViewRule(view.key, text)
    setDraft('')
    setAdding(false)
    setConfirmLarge(null)
    // The field is closed either way: the parent must not reopen it later.
    onCancel?.()
  }

  const listId = `view-rule-suggestions-${view.key}`
  const smallButton = { display: 'flex', alignItems: 'center', gap: 4, fontSize: 'var(--text-xs)', padding: '2px 8px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--color-border)', background: 'transparent', color: 'var(--color-text-secondary)', cursor: 'pointer' } as const
  return (
    <section aria-label="View rules" style={{ padding: '2px 16px 8px 26px', display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <span className="flyout-label" style={{ margin: 0 }}>Rules</span>
        {chips.length === 0 && (
          <span
            title="This view shows a fixed list. Add a rule to keep it up to date as the model changes."
            style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}
          >
            none, fixed list
          </span>
        )}
        <span style={{ marginLeft: 'auto' }} />
        {!adding && (
          <button type="button" onClick={() => setAdding(true)} className="hover-lift" aria-label="Add a rule" title="Add a rule: elements it selects join the view as the model changes" style={smallButton}>
            <Plus size={11} /> Rule
          </button>
        )}
        {hasViewRules(view) && (
          <button
            type="button"
            onClick={() => freezeViewRules(view.key)}
            className="hover-lift"
            aria-label="Freeze rules"
            title="Freeze: turn the rules into the list of elements they select now. New matching elements stop joining the view."
            style={smallButton}
          >
            <Snowflake size={11} /> Freeze
          </button>
        )}
      </div>
      <ul style={{ display: chips.length > 0 ? 'flex' : 'none', flexWrap: 'wrap', gap: 4, listStyle: 'none', margin: 0, padding: 0 }}>
        {chips.map((chip, i) => {
          const label = `${chip.exclude ? 'exclude' : 'include'} ${chip.raw}`
          const warn = chip.count === null || (chip.count === 0 && !chip.exclude)
          const title = chip.count === null
            ? 'c4hero cannot evaluate this rule; it is kept and saved as written'
            : chip.count === 0 ? 'Matches no element' : `Selects ${chip.count} element${chip.count === 1 ? '' : 's'}`
          return (
            <li
              key={`${i}:${label}`}
              data-rule={chip.raw}
              title={title}
              style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '2px 4px 2px 8px', borderRadius: 999, fontSize: 'var(--text-xs)', fontFamily: 'var(--font-mono, monospace)', border: `1px solid ${warn ? 'var(--color-warning, #d29922)' : 'var(--color-border)'}`, background: 'var(--color-surface-2)', color: 'var(--color-text-primary)', maxWidth: '100%' }}
            >
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</span>
              <span aria-label={title} style={{ fontFamily: 'inherit', fontWeight: 700, padding: '0 5px', borderRadius: 999, background: warn ? 'var(--color-tint-warning, rgba(210,153,34,0.18))' : 'var(--color-accent-glow)', color: warn ? 'var(--color-warning, #d29922)' : 'var(--color-accent)' }}>
                {chip.count === null ? '?' : chip.count}
              </span>
              <button
                type="button"
                onClick={() => removeViewRule(view.key, chip.raw, chip.exclude ? 'exclude' : 'include')}
                aria-label={`Remove rule ${label}`}
                title="Remove rule"
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 18, height: 18, borderRadius: 999, border: 'none', background: 'transparent', color: 'var(--color-text-muted)', cursor: 'pointer' }}
              >
                <X size={11} />
              </button>
            </li>
          )
        })}
      </ul>
      {adding && <form
        onSubmit={(e) => { e.preventDefault(); add() }}
        style={{ display: 'flex', gap: 4 }}
      >
        <input
          aria-label="New rule"
          autoFocus
          list={listId}
          value={draft}
          onChange={(e) => { setDraft(e.target.value); setConfirmLarge(null) }}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Escape') { setAdding(false); setDraft(''); onCancel?.() }
          }}
          placeholder="element.tag==Database"
          spellCheck={false}
          style={{ flex: 1, minWidth: 0, fontSize: 'var(--text-sm)', fontFamily: 'var(--font-mono, monospace)', background: 'var(--color-surface-2)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', padding: '4px 8px', color: 'var(--color-text-primary)', outline: 'none' }}
        />
        <datalist id={listId}>
          {options.map((o) => <option key={o} value={o} />)}
        </datalist>
        <button
          type="submit"
          disabled={!valid}
          style={{ fontSize: 'var(--text-sm)', padding: '4px 10px', borderRadius: 'var(--radius-sm)', border: 'none', background: 'var(--color-accent-subtle)', color: 'var(--color-accent)', cursor: 'pointer', opacity: valid ? 1 : 0.5 }}
        >
          {confirmLarge === text ? 'Add anyway' : 'Add rule'}
        </button>
      </form>}
      {adding && (problem || preview) && (
        <span role="status" style={{ fontSize: 'var(--text-xs)', color: problem || preview?.length === 0 || confirmLarge === text ? 'var(--color-warning, #d29922)' : 'var(--color-text-muted)' }}>
          {problem
            ?? (confirmLarge === text ? `Adds ${preview!.length} elements to the view. Add anyway?`
              : preview!.length === 0 ? 'Matches no element yet' : `Selects ${preview!.length} element${preview!.length === 1 ? '' : 's'}`)}
        </span>
      )}
    </section>
  )
}
