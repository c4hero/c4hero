import { FolderOpen, Folder, FileText, Plus, X, FileInput, Layers, ChevronRight } from 'lucide-react'
import { hasFolderAccess } from '@/lib/folderIO'
import RowMenu from './RowMenu'
import { TEMPLATES } from './templateCatalog'
import {
  WelcomeMark,
  WelcomeButton,
  PageHead,
  TypeIcon,
  TypeChip,
  Tag,
  WelcomeFooter,
} from './WelcomeAtoms'
import { relativeTime, plural, type ElementKind } from './welcomeFormat'

type RecentFolder = {
  name: string
  path: string
  displayName?: string
  openedAt?: string
  workspaceCount?: number
  lastModified?: number
}

type StartupProps = {
  onCreateCollection: () => void
  onOpenCollection: () => void
  onOpenRecent: (name: string) => void
  onRemoveRecent: (name: string) => void
  onOpenFile: () => void
  /** Import a C4-PlantUML or Mermaid C4 file (TEA-255). */
  onImportForeign: () => void
  /** Open a template in memory, unsaved, by its catalog filename. */
  onOpenTemplate: (name: string) => void
  recentFolders: RecentFolder[]
}

/** The start screen: recent collections once there are some, otherwise the
 *  first-run page (which also covers browsers without folder access). */
export default function StartupView(props: StartupProps) {
  const canUseCollections = hasFolderAccess()
  if (canUseCollections && props.recentFolders.length > 0) return <Home {...props} />
  return <FirstRun {...props} canUseCollections={canUseCollections} />
}

// ─── Home ───────────────────────────────────────────────────────────

function Home({
  onCreateCollection,
  onOpenCollection,
  onOpenRecent,
  onRemoveRecent,
  onImportForeign,
  recentFolders,
}: StartupProps) {
  return (
    <>
      <WelcomeMark />
      <main className="welcome-main">
        <PageHead
          title="Welcome back"
          summary="Pick up where you left off, or start something new."
          actions={
            <>
              <WelcomeButton variant="primary" onClick={onCreateCollection}>
                <Plus size={15} />
                New collection
              </WelcomeButton>
              <WelcomeButton onClick={onOpenCollection} ariaLabel="Open collection">
                <FolderOpen size={15} />
                <span>Open<span className="welcome-wide"> collection</span></span>
              </WelcomeButton>
              <WelcomeButton onClick={onImportForeign} ariaLabel="Import PlantUML or Mermaid">
                <FileInput size={15} />
                <span>Import<span className="welcome-wide"> PlantUML / Mermaid</span></span>
              </WelcomeButton>
            </>
          }
        />

        <section className="welcome-section" aria-labelledby="welcome-recent-heading">
          <div className="welcome-list-head">
            <h2 id="welcome-recent-heading">Recent collections</h2>
            <span>{plural(recentFolders.length, 'collection')}</span>
          </div>
          <ul className="welcome-list">
            {recentFolders.slice(0, 8).map((folder) => (
              <CollectionRow
                key={folder.path}
                folder={folder}
                onOpen={() => onOpenRecent(folder.name)}
                onRemove={() => onRemoveRecent(folder.name)}
              />
            ))}
          </ul>
        </section>
      </main>
      <WelcomeFooter />
    </>
  )
}

function CollectionRow({ folder, onOpen, onRemove }: { folder: RecentFolder; onOpen: () => void; onRemove: () => void }) {
  const label = folder.displayName || folder.name
  const count = folder.workspaceCount
  const openedAt = folder.openedAt ? Date.parse(folder.openedAt) : NaN
  const when = folder.lastModified !== undefined
    ? `edited ${relativeTime(folder.lastModified)}`
    : Number.isNaN(openedAt) ? null : `opened ${relativeTime(openedAt)}`

  return (
    <li className="welcome-row">
      <button type="button" className="welcome-row-open" onClick={onOpen}>
        <TypeIcon kind="system"><Folder size={15} /></TypeIcon>
        <span className="welcome-row-text">
          <span className="welcome-row-name">{label}</span>
          <span className="welcome-row-slug">{folder.name}/</span>
        </span>
      </button>
      <span className="welcome-row-tags">
        {count !== undefined && <Tag>{count === 0 ? 'empty' : plural(count, 'workspace')}</Tag>}
        {when && <Tag>{when}</Tag>}
      </span>
      <RowMenu
        ariaLabel={`More actions for ${label}`}
        items={[{ label: 'Remove from recents', icon: <X size={13} />, onSelect: onRemove, danger: true }]}
      />
      <span className="welcome-chev" aria-hidden="true"><ChevronRight size={16} /></span>
    </li>
  )
}

// ─── First run ──────────────────────────────────────────────────────

/** How each template is described in the first-run example list. */
const EXAMPLES: Record<string, { kind: ElementKind; summary: string }> = {
  'big-bank.dsl': { kind: 'system', summary: 'Enterprise landscape' },
  'microservices.dsl': { kind: 'container', summary: 'API gateway, shared infra' },
  'monolith.dsl': { kind: 'component', summary: 'Three tiers, one database' },
  'event-driven.dsl': { kind: 'infra', summary: 'Services over a broker' },
}

const FACTS: { kind: ElementKind; label: string; text: string }[] = [
  { kind: 'system', label: 'Format', text: 'plain-text .dsl' },
  { kind: 'container', label: 'Storage', text: 'your folder' },
  { kind: 'person', label: 'Model', text: 'C4' },
  { kind: 'infra', label: 'Licence', text: 'Apache-2.0' },
]

function FirstRun({
  canUseCollections,
  onCreateCollection,
  onOpenCollection,
  onOpenFile,
  onImportForeign,
  onOpenTemplate,
}: StartupProps & { canUseCollections: boolean }) {
  return (
    <>
      <WelcomeMark />
      <main className="welcome-main welcome-main-wide">
        <div className="welcome-hero">
          <h1 className="welcome-display">Diagram your architecture.{' '}<br />Keep it in your repo.</h1>
          <p className="welcome-lede">A visual editor for C4 models that saves to plain files. Pick how you want to begin.</p>
        </div>

        <div className="welcome-columns">
          <StartColumn
            kind="system"
            icon={<Folder size={19} />}
            title="Start a collection"
            text={<>A collection is a folder of <code>.dsl</code> files, like a repo’s docs/ folder. Each file is one workspace.</>}
            note={canUseCollections
              ? 'Needs a browser that can open folders, such as Chrome or Edge.'
              : 'This browser can’t open folders. Use Chrome or Edge for collections.'}
          >
            <WelcomeButton variant="primary" onClick={onCreateCollection} disabled={!canUseCollections}>
              <Plus size={15} />
              New collection
            </WelcomeButton>
            <WelcomeButton onClick={onOpenCollection} disabled={!canUseCollections}>
              <FolderOpen size={15} />
              Open collection
            </WelcomeButton>
          </StartColumn>

          <StartColumn
            kind="container"
            icon={<Layers size={19} />}
            title="Explore an example"
            text="Open a finished model and look around. Nothing is saved until you choose to."
            note="Opens unsaved."
          >
            <ul className="welcome-examples">
              {TEMPLATES.map((t) => {
                const ex = EXAMPLES[t.name] ?? { kind: 'container' as const, summary: t.tagline }
                return (
                  <li key={t.name} className="welcome-row">
                    <button type="button" className="welcome-row-open" onClick={() => onOpenTemplate(t.name)}>
                      <TypeIcon kind={ex.kind} size="sm"><Layers size={13} /></TypeIcon>
                      <span className="welcome-row-text">
                        <span className="welcome-row-name">{t.label}</span>
                        <span className="welcome-row-sub">{ex.summary}</span>
                      </span>
                    </button>
                    <span className="welcome-chev" aria-hidden="true"><ChevronRight size={16} /></span>
                  </li>
                )
              })}
            </ul>
          </StartColumn>

          <StartColumn
            kind="external"
            icon={<FileText size={19} />}
            title="Bring a diagram"
            text="Already have one? Open a Structurizr file, or convert a C4 diagram from another tool."
            note="Works in every browser."
          >
            <WelcomeButton onClick={onOpenFile}>
              <FileText size={15} />
              Open a .dsl file
            </WelcomeButton>
            <WelcomeButton onClick={onImportForeign} ariaLabel="Import PlantUML or Mermaid">
              <FileInput size={15} />
              Import PlantUML / Mermaid
            </WelcomeButton>
          </StartColumn>
        </div>

        <dl className="welcome-facts">
          {FACTS.map((f) => (
            <div key={f.label}>
              <dt><TypeChip kind={f.kind}>{f.label}</TypeChip></dt>
              <dd>{f.text}</dd>
            </div>
          ))}
        </dl>
      </main>
      <WelcomeFooter />
    </>
  )
}

function StartColumn({
  kind,
  icon,
  title,
  text,
  note,
  children,
}: {
  kind: ElementKind
  icon: React.ReactNode
  title: string
  text: React.ReactNode
  note: string
  children: React.ReactNode
}) {
  return (
    <section className="welcome-column" aria-label={title}>
      <TypeIcon kind={kind} size="lg">{icon}</TypeIcon>
      <h2>{title}</h2>
      <p>{text}</p>
      <div className="welcome-column-body">{children}</div>
      <span className="welcome-column-note">{note}</span>
    </section>
  )
}
