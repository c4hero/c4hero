import type { MatchedProposal, MatchedElement, MatchedRelationship } from '@/lib/repoScan'
import type { EditOp, EditPlan } from './types'

// A reviewed repository-scan proposal → an EditPlan, so it applies through the
// same applyEditPlan seam as every assistant change: one undo entry, invalid
// ops skipped and reported. Selection is by proposal key; a relationship is
// only included when both its ends exist or are being added.

const SYSTEM_REF = 'scan:system'

/** The new elements a scan would add, minus those already in the model. */
export function newElements(m: MatchedProposal): MatchedElement[] {
  return m.elements.filter((e) => !e.existing)
}

/** Existing elements the scan matched that don't yet record this code
 *  location — recording it is offered as an update. */
export function locatable(m: MatchedProposal): MatchedElement[] {
  return m.elements.filter((e) => e.existing && e.kind !== 'external' && e.path && e.existing.path !== e.path)
}

/** Relationships the model doesn't have yet. */
export function newRelationships(m: MatchedProposal): MatchedRelationship[] {
  return m.relationships.filter((r) => !r.existing)
}

/** Whether a relationship can be applied with this selection: each end is
 *  an existing element or a selected new one. */
export function relationshipReady(m: MatchedProposal, r: MatchedRelationship, selected: ReadonlySet<string>): boolean {
  const ok = (key: string) => {
    const e = m.elements.find((x) => x.key === key)
    return !!e && (!!e.existing || selected.has(e.key))
  }
  return ok(r.sourceKey) && ok(r.destinationKey)
}

/** The keys selected by default: suggested new elements, location updates,
 *  and every new relationship. */
export function defaultSelection(m: MatchedProposal): Set<string> {
  const s = new Set<string>()
  for (const e of newElements(m)) if (e.suggested) s.add(e.key)
  // Recording a first code location is safe; replacing one the user already
  // recorded is offered but never pre-selected.
  for (const e of locatable(m)) if (!e.existing!.path) s.add(`path:${e.key}`)
  for (const r of newRelationships(m)) s.add(r.key)
  return s
}

/** How many ticked rows a plan applies: its operations, minus the software
 *  system the plan adds on its own to hold new containers (not a row). */
export function tickedRowCount(plan: EditPlan): number {
  return plan.operations.filter((o) => !(o.op === 'addSoftwareSystem' && o.ref === SYSTEM_REF)).length
}

export function scanToEditPlan(m: MatchedProposal, selected: ReadonlySet<string>): EditPlan {
  const ops: EditOp[] = []
  const refOf = new Map<string, string>()
  for (const e of m.elements) if (e.existing) refOf.set(e.key, e.existing.id)

  const adds = newElements(m).filter((e) => selected.has(e.key))
  const needsSystem = adds.some((e) => e.kind !== 'external')
  const parent = m.system?.id ?? SYSTEM_REF
  if (needsSystem && !m.system) ops.push({ op: 'addSoftwareSystem', ref: SYSTEM_REF, name: m.systemName })

  for (const e of adds) {
    const ref = `scan:${e.key}`
    refOf.set(e.key, ref)
    if (e.kind === 'external') {
      ops.push({ op: 'addSoftwareSystem', ref, name: e.name, external: true, ...(e.description && { description: e.description }) })
      continue
    }
    ops.push({
      op: 'addContainer', ref, parent, name: e.name,
      ...(e.technology && { technology: e.technology }),
      ...(e.description && { description: e.description }),
      ...(e.tags.length && { tags: e.tags }),
      ...(e.path && { codePath: e.path }),
    })
  }
  for (const e of locatable(m)) {
    if (selected.has(`path:${e.key}`)) ops.push({ op: 'updateElement', id: e.existing!.id, codePath: e.path })
  }
  for (const r of newRelationships(m)) {
    if (!selected.has(r.key) || !relationshipReady(m, r, selected)) continue
    ops.push({
      op: 'addRelationship',
      source: refOf.get(r.sourceKey)!,
      destination: refOf.get(r.destinationKey)!,
      description: r.description,
      ...(r.technology && { technology: r.technology }),
    })
  }
  return { operations: ops }
}
