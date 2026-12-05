import { useMemo, useRef, useState } from 'react'
import { FolderSearch, Check, Loader2, AlertCircle, FileCode2, RotateCw, ShieldCheck } from 'lucide-react'
import { useWorkspaceStore } from '@/store/workspace'
import { hasFolderAccess } from '@/lib/folderIO'
import {
  scanRepository, directoryHandleTree, matchProposal, systemCandidates,
  SKIP_REASON_LABEL, MANIFEST_READERS,
  type ScanResult, type SystemTarget, type MatchedProposal, type MatchedElement, type MatchedRelationship, type SkipReason,
} from '@/lib/repoScan'
import {
  scanToEditPlan, defaultSelection, newElements, newRelationships, locatable, relationshipReady, tickedRowCount,
} from '@/lib/ai/scanPlan'
import type { Workspace } from '@/types/model'
import { C, blurb } from './aiTheme'
import { runApply, plural, type AppliedInfo } from './aiHelpers'
import { AppliedSummary, Empty, ErrorLine, Notice } from './aiPrimitives'
import { usePersistentState } from './sessionCache'
import { createLogger } from '@/lib/logger'

const log = createLogger('ai:scan')

// ─── "From your code": propose containers from a local repository ───
//
// Deterministic and key-less: the scan reads build/deploy manifests in the
// browser (lib/repoScan) and makes no AI call. Its proposal is reviewed here
// row by row and applied through the EditPlan seam — one undo entry, existing
// elements matched rather than duplicated.

const KIND_LABEL = { container: 'Container', datastore: 'Datastore', queue: 'Queue', external: 'External system' } as const

/** The manifest kinds, for the intro and the empty state. */
const READ_LIST = 'package.json, pnpm-workspace.yaml, go.mod, go.work, Cargo.toml, pyproject.toml, requirements.txt, pom.xml, build.gradle, settings.gradle, .csproj, Dockerfile and docker-compose / compose files'

function kb(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${Math.round(bytes / 1024)} KB`
}

export function ScanBody({ workspace }: { workspace: Workspace | null }) {
  const [result, setResult] = usePersistentState<ScanResult | null>('scan.result', null)
  const [target, setTarget] = usePersistentState<SystemTarget>('scan.target', { mode: 'auto' })
  const [selection, setSelection] = usePersistentState<string[] | null>('scan.selected', null)
  const [applied, setApplied] = usePersistentState<AppliedInfo | null>('scan.applied', null)
  const [scanning, setScanning] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const supported = hasFolderAccess()

  const matched = useMemo(
    () => (result ? matchProposal(result.proposal, workspace, target) : null),
    [result, workspace, target],
  )
  // Until the user touches a checkbox, the selection follows the defaults —
  // so re-matching after an apply or a target change stays sensible.
  const selected = useMemo(
    () => (selection ? new Set(selection) : matched ? defaultSelection(matched) : new Set<string>()),
    [selection, matched],
  )
  const plan = useMemo(() => (matched ? scanToEditPlan(matched, selected) : { operations: [] }), [matched, selected])

  async function pick() {
    if (!supported || scanning) return
    let handle: FileSystemDirectoryHandle
    try {
      handle = await window.showDirectoryPicker({ mode: 'read' })
    } catch (err) {
      // Cancelling the picker is not an error.
      if (!(err instanceof Error && err.name === 'AbortError')) { log.warn('directory picker failed', err); setError('Could not open that folder.') }
      return
    }
    setScanning(true); setError(null)
    try {
      const r = await scanRepository(directoryHandleTree(handle))
      setResult(r); setSelection(null); setApplied(null); setTarget({ mode: 'auto' })
    } catch (err) {
      log.warn('scan failed', err)
      setError('The scan could not read that folder.')
    } finally {
      setScanning(false)
    }
  }

  function toggle(key: string) {
    const next = new Set(selected)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    setSelection([...next])
  }

  function apply() {
    const ws = useWorkspaceStore.getState().workspace
    if (!ws || !plan.operations.length) return
    // Keep the selection: applied rows drop out of the proposal on their own
    // (they now match the model), unticked rows stay unticked.
    setSelection([...selected])
    const info = runApply(plan, ws)
    // Count what the button counted: the software system the plan adds on its
    // own to hold new containers is not a ticked row.
    const ownSystem = plan.operations.length > tickedRowCount(plan)
      && (useWorkspaceStore.getState().workspace?.model.softwareSystems.length ?? 0) > ws.model.softwareSystems.length
      && info.appliedCount > 0
    setApplied({ ...info, appliedCount: info.appliedCount - (ownSystem ? 1 : 0) })
    // "New system" would keep proposing everything as new (and a second Apply
    // would duplicate it); target the system just created instead. Auto can't
    // be trusted to find it: an older system may share its name.
    if (target.mode === 'new') {
      const before = new Set(ws.model.softwareSystems.map((s) => s.id))
      const created = useWorkspaceStore.getState().workspace?.model.softwareSystems.find((s) => !before.has(s.id))
      setTarget(created ? { mode: 'existing', id: created.id } : { mode: 'auto' })
    }
    // Bring the outcome (and its Undo) into view.
    scrollRef.current?.scrollTo?.({ top: 0, behavior: 'smooth' })
  }
  function undo() {
    useWorkspaceStore.getState().undo()
    setApplied(null)
    // Undoing an apply that created the targeted system brings back "new".
    const systems = useWorkspaceStore.getState().workspace?.model.softwareSystems ?? []
    if (target.mode === 'existing' && !systems.some((s) => s.id === target.id)) setTarget({ mode: 'new' })
  }

  const shell = (children: React.ReactNode) => (
    <div ref={scrollRef} data-scroll style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '16px 18px 22px' }}>{children}</div>
  )
  if (!supported) {
    return shell(
      <Intro>
        <div role="note" style={{ marginTop: 14, display: 'flex', gap: 8, padding: '10px 12px', borderRadius: 10, border: '1px solid rgba(249,115,22,0.3)', background: 'rgba(249,115,22,0.08)', fontSize: 12.5, lineHeight: 1.5, color: C.warnText }}>
          <AlertCircle size={14} style={{ flex: 'none', marginTop: 2 }} />
          <span>Scanning a repository needs folder access (the File System Access API), which only Chromium-based browsers such as Chrome, Edge and Brave provide. Everything else in c4hero works here; open c4hero in one of those browsers to scan a repository.</span>
        </div>
      </Intro>,
    )
  }
  if (!workspace) {
    return shell(<Intro><Empty>Open or create a workspace first. The scan adds what it finds to the open model.</Empty></Intro>)
  }

  return shell(
    <>
      {!result && (
        <Intro>
          <button onClick={() => void pick()} disabled={scanning} className="c4ai-pri" data-testid="scan-pick"
            style={{ marginTop: 14, display: 'inline-flex', alignItems: 'center', gap: 8, height: 38, padding: '0 16px', borderRadius: 10, border: 'none', background: C.accent, color: C.ink, fontSize: 13, fontWeight: 700, cursor: 'pointer', opacity: scanning ? 0.6 : 1 }}>
            {scanning ? <Loader2 size={15} className="animate-spin" /> : <FolderSearch size={15} />}
            {scanning ? 'Scanning…' : 'Choose a repository folder…'}
          </button>
        </Intro>
      )}
      <ErrorLine error={error} />
      {result && matched && (
        <>
          <ReportCard result={result} onRescan={() => void pick()} scanning={scanning} />
          {applied && <AppliedSummary info={applied} onUndo={undo} />}
          <Proposal matched={matched} selected={selected} onToggle={toggle}
            workspace={workspace} target={target} onTarget={(t) => { setTarget(t); setSelection(null) }} />
          {plan.operations.length > 0 && (
            <button onClick={apply} className="c4ai-pri" data-testid="scan-apply"
              style={{ marginTop: 16, width: '100%', height: 40, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 11, border: 'none', background: C.accent, color: C.ink, fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
              <Check size={15} /> Apply {plural(tickedRowCount(plan), 'change', 'changes')}
            </button>
          )}
        </>
      )}
    </>,
  )
}

function Intro({ children }: { children?: React.ReactNode }) {
  return (
    <div style={{ padding: '4px 0 0' }}>
      <div style={{ fontSize: 14, fontWeight: 700, color: C.text }}>Propose containers from a repository</div>
      <p style={{ ...blurb, margin: '7px 0 0', fontSize: 12.5, lineHeight: 1.55 }}>
        Pick a local folder and c4hero reads its build and deploy manifests ({READ_LIST}) to propose containers,
        datastores, queues, external systems and the relationships between them. You review every change before it is applied.
      </p>
      <div style={{ marginTop: 10, display: 'flex', alignItems: 'flex-start', gap: 7, fontSize: 11.5, lineHeight: 1.5, color: C.muted2 }}>
        <ShieldCheck size={13} style={{ flex: 'none', marginTop: 2, color: C.green }} />
        <span>Read-only and local: no source code is read, nothing is uploaded, no AI is used and no key is needed.</span>
      </div>
      {children}
    </div>
  )
}

function ReportCard({ result, onRescan, scanning }: { result: ScanResult; onRescan: () => void; scanning: boolean }) {
  const r = result.report
  const skipped = (Object.entries(r.skippedCounts) as [SkipReason, number][]).filter(([, n]) => n > 0)
  return (
    <div data-testid="scan-report" style={{ padding: 13, borderRadius: 12, border: `1px solid ${C.border}`, background: C.card }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <FileCode2 size={15} color={C.accent} style={{ flex: 'none' }} />
        <span style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 700, color: C.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.root}</span>
        <button onClick={onRescan} disabled={scanning} className="c4ai-ghost" aria-label="Scan another folder"
          style={{ flex: 'none', display: 'inline-flex', alignItems: 'center', gap: 5, height: 26, padding: '0 9px', borderRadius: 8, border: `1px solid ${C.border}`, background: 'transparent', color: C.text2, fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
          {scanning ? <Loader2 size={12} className="animate-spin" /> : <RotateCw size={12} />} Scan again
        </button>
      </div>
      <div style={{ marginTop: 7, fontSize: 12, lineHeight: 1.5, color: C.text2 }}>
        Read {plural(r.manifests.length, 'manifest', 'manifests')} ({kb(r.bytesRead)}) across {plural(r.dirsVisited, 'folder', 'folders')}.
        {' '}No AI used, 0 tokens.
      </div>
      {skipped.length > 0 && (
        <div style={{ marginTop: 3, fontSize: 11.5, lineHeight: 1.5, color: C.muted2 }}>
          Skipped: {skipped.map(([reason, n]) => `${SKIP_REASON_LABEL[reason]} (${n})`).join(' · ')}
        </div>
      )}
      {r.capped && <Notice text="Part of the repository was not read because a scan limit was reached. The proposal may be incomplete." />}
      <details style={{ marginTop: 8 }}>
        <summary style={{ fontSize: 12, color: C.accent, cursor: 'pointer' }}>What was scanned</summary>
        <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 3, fontFamily: 'ui-monospace, monospace', fontSize: 11, color: C.text2 }}>
          {r.manifests.map((m) => <div key={m.path} style={{ wordBreak: 'break-all' }}>{m.path} <span style={{ color: C.muted3 }}>· {kb(m.bytes)}</span></div>)}
          {r.skipped.map((s) => (
            <div key={`${s.path}|${s.reason}`} style={{ wordBreak: 'break-all', color: C.muted2 }}>{s.path} <span style={{ color: C.muted3 }}>· skipped: {SKIP_REASON_LABEL[s.reason]}</span></div>
          ))}
          {r.skipped.length < Object.values(r.skippedCounts).reduce((a, b) => a + (b ?? 0), 0) && (
            <div style={{ color: C.muted3 }}>… and more skipped items not listed.</div>
          )}
        </div>
        <div style={{ marginTop: 8, fontSize: 11, lineHeight: 1.5, color: C.muted3 }}>
          Limits: {r.limits.maxDepth} folder levels, {r.limits.maxEntries.toLocaleString()} entries, {r.limits.maxManifests} manifests, {kb(r.limits.maxFileBytes)} per file, {kb(r.limits.maxTotalBytes)} in total.
          Dependency, build-output and hidden folders, Python virtualenvs and paths in the root .gitignore are skipped. Readers: {MANIFEST_READERS.map((x) => x.id).join(', ')}.
        </div>
      </details>
    </div>
  )
}

function Proposal({ matched, selected, onToggle, workspace, target, onTarget }: {
  matched: MatchedProposal
  selected: ReadonlySet<string>
  onToggle: (key: string) => void
  workspace: Workspace
  target: SystemTarget
  onTarget: (t: SystemTarget) => void
}) {
  const adds = newElements(matched)
  const containers = adds.filter((e) => e.kind === 'container')
  const infra = adds.filter((e) => e.kind === 'datastore' || e.kind === 'queue')
  const externals = adds.filter((e) => e.kind === 'external')
  const rels = newRelationships(matched)
  const locate = locatable(matched)
  const known = matched.elements.filter((e) => e.existing)
  const name = (key: string) => matched.elements.find((e) => e.key === key)?.existing?.name ?? matched.elements.find((e) => e.key === key)?.name ?? key
  const systems = systemCandidates(workspace)
  const value = matched.system ? matched.system.id : '__new'

  if (!matched.elements.length) {
    return <div style={{ marginTop: 14 }}><Empty>No manifests here describe a deployable unit. The scan reads {READ_LIST}.</Empty></div>
  }
  return (
    <div style={{ marginTop: 14 }}>
      {(containers.length > 0 || infra.length > 0) && (
        <label style={{ display: 'flex', flexDirection: 'column', gap: 5, marginBottom: 4 }}>
          <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase', color: C.muted3 }}>Add containers to</span>
          <select value={value} aria-label="Software system for the new containers"
            onChange={(e) => onTarget(e.target.value === '__new' ? { mode: 'new' } : { mode: 'existing', id: e.target.value })}
            style={{ height: 32, padding: '0 8px', borderRadius: 8, border: `1px solid ${C.border}`, background: C.card, color: C.text, fontSize: 12.5 }}>
            <option value="__new">New software system “{matched.systemName}”</option>
            {systems.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          {target.mode === 'auto' && matched.system && (
            <span style={{ fontSize: 11, color: C.muted2 }}>Matched by {matched.system.by === 'path' ? 'recorded code locations' : 'name'}.</span>
          )}
        </label>
      )}
      <Group title="Containers" items={containers} selected={selected} onToggle={onToggle} />
      <Group title="Datastores and queues" items={infra} selected={selected} onToggle={onToggle} />
      <Group title="External systems" items={externals} selected={selected} onToggle={onToggle} />
      {rels.length > 0 && (
        <Section title="Relationships">
          {rels.map((r) => <RelRow key={r.key} r={r} name={name} ready={relationshipReady(matched, r, selected)} checked={selected.has(r.key)} onToggle={() => onToggle(r.key)} />)}
        </Section>
      )}
      {locate.length > 0 && (
        <Section title="Record code locations">
          {locate.map((e) => (
            <Row key={e.key} checked={selected.has(`path:${e.key}`)} onToggle={() => onToggle(`path:${e.key}`)}
              title={e.existing!.name} meta={`c4hero.path = ${e.path}`} evidence={e.evidence} />
          ))}
        </Section>
      )}
      {known.length > 0 && (
        <Section title="Already in the model">
          {known.map((e) => (
            <div key={e.key} style={{ fontSize: 12, lineHeight: 1.5, color: C.muted2, padding: '2px 0' }}>
              <span style={{ color: C.text2 }}>{e.existing!.name}</span> · matched {e.name !== e.existing!.name ? `“${e.name}” ` : ''}by {e.existing!.by === 'path' ? 'code location' : e.existing!.by}
            </div>
          ))}
        </Section>
      )}
      {!adds.length && !rels.length && !locate.length && (
        <div style={{ marginTop: 12 }}><Empty>Everything this scan found is already in the model.</Empty></div>
      )}
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div style={{ marginTop: 14 }}>
      <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase', color: C.muted3, marginBottom: 6 }}>{title}</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>{children}</div>
    </div>
  )
}

function Group({ title, items, selected, onToggle }: { title: string; items: MatchedElement[]; selected: ReadonlySet<string>; onToggle: (k: string) => void }) {
  if (!items.length) return null
  return (
    <Section title={title}>
      {items.map((e) => (
        <Row key={e.key} checked={selected.has(e.key)} onToggle={() => onToggle(e.key)}
          title={e.name} meta={[KIND_LABEL[e.kind], e.technology, e.path && e.path !== e.technology ? e.path : undefined].filter(Boolean).join(' · ')}
          evidence={e.evidence} note={e.note} />
      ))}
    </Section>
  )
}

function RelRow({ r, name, ready, checked, onToggle }: { r: MatchedRelationship; name: (k: string) => string; ready: boolean; checked: boolean; onToggle: () => void }) {
  return (
    <Row checked={checked && ready} disabled={!ready} onToggle={onToggle}
      title={`${name(r.sourceKey)} → ${name(r.destinationKey)}`}
      meta={[r.description, r.technology].filter(Boolean).join(' · ')}
      evidence={r.evidence} note={ready ? undefined : 'Select both ends to add this relationship'} />
  )
}

function Row({ checked, disabled, onToggle, title, meta, evidence, note }: {
  checked: boolean; disabled?: boolean; onToggle: () => void
  title: string; meta?: string; evidence: string[]; note?: string
}) {
  return (
    <label style={{ display: 'flex', gap: 9, padding: '8px 10px', borderRadius: 9, border: `1px solid ${checked ? C.borderStrong : C.border}`, background: checked ? 'rgba(88,166,255,0.06)' : 'transparent', cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.55 : 1 }}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={onToggle} style={{ marginTop: 2, accentColor: C.accent, flex: 'none' }} />
      <span style={{ minWidth: 0, flex: 1 }}>
        <span style={{ display: 'block', fontSize: 12.5, fontWeight: 600, color: C.text, wordBreak: 'break-word' }}>{title}</span>
        {meta && <span style={{ display: 'block', fontSize: 11.5, color: C.muted, marginTop: 1, wordBreak: 'break-word' }}>{meta}</span>}
        <span style={{ display: 'block', fontFamily: 'ui-monospace, monospace', fontSize: 10.5, color: C.muted3, marginTop: 3, wordBreak: 'break-all' }}>{evidence.join(', ')}</span>
        {note && <span style={{ display: 'block', fontSize: 11, color: C.warnText, marginTop: 3 }}>{note}</span>}
      </span>
    </label>
  )
}
