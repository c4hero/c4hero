import { useMemo, useState } from 'react'
import { FolderOpen, Plus, ChevronRight, Pencil, Trash2, Box, Map as MapIcon, LayoutTemplate, FileText } from 'lucide-react'
import RowMenu from './RowMenu'
import { WorkspaceEditDialog } from './WelcomeDialogs'
import type { FolderWorkspace } from './WelcomeLeaves'
import { scopeLabel } from './workspaceScopeMeta'
import {
  WelcomeMark,
  WelcomeButton,
  PageHead,
  SearchField,
  TypeIcon,
  TypeChip,
  Tag,
  WelcomeFooter,
} from './WelcomeAtoms'
import { workspaceLabel, relativeTime, plural, scopeKind, type ElementKind } from './welcomeFormat'

type RecentFolder = { name: string; path: string; displayName?: string }
type BlankScope = 'softwaresystem' | 'landscape'

export default function CollectionView({
  dirHandle,
  workspaces,
  recentFolders,
  onOpenWorkspace,
  onRenameWorkspace,
  onDeleteWorkspace,
  onBlankWorkspace,
  onImportDSL,
  onTemplate,
  onOpenCollection,
  onCreateCollection,
  onRenameCollection,
  onOpenRecent,
  onBack,
}: {
  dirHandle: FileSystemDirectoryHandle | null
  workspaces: FolderWorkspace[]
  recentFolders: RecentFolder[]
  onOpenWorkspace: (name: string) => void
  onRenameWorkspace: (oldName: string, newName: string) => void
  onDeleteWorkspace: (name: string) => void
  /** Opens the new-workspace dialog, with a scope already picked if given. */
  onBlankWorkspace: (scope?: BlankScope) => void
  onImportDSL: () => void
  onTemplate: () => void
  onOpenCollection: () => void
  onCreateCollection: () => void
  onRenameCollection: () => void
  onOpenRecent: (name: string) => void
  onBack: () => void
}) {
  const [query, setQuery] = useState('')
  const [editingWorkspace, setEditingWorkspace] = useState<FolderWorkspace | null>(null)

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return workspaces
    return workspaces.filter((ws) => workspaceLabel(ws.name).toLowerCase().includes(q))
  }, [workspaces, query])

  const count = workspaces.length
  const currentSlug = dirHandle?.name ?? 'collection'
  const collectionName = recentFolders.find((f) => f.name === currentSlug)?.displayName || currentSlug
  const others = recentFolders.filter((f) => f.name !== currentSlug).slice(0, 4)

  return (
    <>
      <WelcomeMark onBack={onBack} />
      <main className="welcome-main welcome-main-collection">
        <PageHead
          title="Workspaces"
          summary={count === 0
            ? <><code>{currentSlug}/</code> has no workspaces yet.</>
            : <>{plural(count, 'workspace')} in <code>{currentSlug}/</code>. Each one is a single <code>.dsl</code> file.</>}
          actions={count > 0 && dirHandle ? (
            <WelcomeButton variant="primary" ariaLabel="New Workspace" onClick={() => onBlankWorkspace()}>
              <Plus size={15} />
              New workspace
            </WelcomeButton>
          ) : undefined}
        />

        <nav className="welcome-switcher" aria-label="Collections">
          <span className="welcome-chip" aria-current="page">
            <span className="welcome-chip-label">{collectionName}</span>
            <span className="welcome-chip-count">{count}</span>
          </span>
          <RowMenu
            ariaLabel={`Collection actions for ${collectionName}`}
            items={[{ label: 'Rename collection', icon: <Pencil size={13} />, onSelect: onRenameCollection }]}
          />
          {others.map((folder) => (
            <button key={folder.path} type="button" className="welcome-chip" onClick={() => onOpenRecent(folder.name)}>
              <span className="welcome-chip-label">{folder.displayName || folder.name}</span>
            </button>
          ))}
          <span className="welcome-switcher-actions">
            <WelcomeButton onClick={onOpenCollection} ariaLabel="Open collection">
              <FolderOpen size={14} />
              Open
            </WelcomeButton>
            <WelcomeButton onClick={onCreateCollection} ariaLabel="New collection">
              <Plus size={14} />
              New
            </WelcomeButton>
          </span>
        </nav>

        {count > 0 && <SearchField label="Search workspaces" value={query} onChange={setQuery} />}

        {count === 0 ? (
          <EmptyCollection onBlankWorkspace={onBlankWorkspace} onTemplate={onTemplate} onImportDSL={onImportDSL} />
        ) : filtered.length === 0 ? (
          <p className="welcome-no-results">No workspaces match “{query.trim()}”.</p>
        ) : (
          <ul className="welcome-list">
            {filtered.map((ws) => (
              <WorkspaceRow
                key={ws.name}
                workspace={ws}
                onOpen={() => onOpenWorkspace(ws.name)}
                onEdit={() => setEditingWorkspace(ws)}
                onDelete={() => onDeleteWorkspace(ws.name)}
              />
            ))}
          </ul>
        )}
      </main>

      {editingWorkspace && (
        <WorkspaceEditDialog
          name={workspaceLabel(editingWorkspace.name)}
          onRename={(newName) => {
            onRenameWorkspace(editingWorkspace.name, newName)
            setEditingWorkspace(null)
          }}
          onDelete={() => {
            onDeleteWorkspace(editingWorkspace.name)
            setEditingWorkspace(null)
          }}
          onClose={() => setEditingWorkspace(null)}
        />
      )}

      <WelcomeFooter />
    </>
  )
}

function WorkspaceRow({
  workspace,
  onOpen,
  onEdit,
  onDelete,
}: {
  workspace: FolderWorkspace
  onOpen: () => void
  onEdit: () => void
  onDelete: () => void
}) {
  const label = workspaceLabel(workspace.name)
  const elementCount = workspace.elementCount ?? 0
  const viewCount = workspace.viewCount ?? 0
  const kind = scopeKind(workspace.scope)
  const modified = workspace.modifiedAt ? `edited ${relativeTime(workspace.modifiedAt)}` : 'ready to edit'

  return (
    <li className="welcome-row">
      <button type="button" className="welcome-row-open" onClick={onOpen}>
        <TypeIcon kind={kind}>{workspace.scope === 'landscape' ? <MapIcon size={15} /> : <Box size={15} />}</TypeIcon>
        <span className="welcome-row-text">
          <span className="welcome-row-name">{label}</span>
          <span className="welcome-row-meta">
            <TypeChip kind={kind}>{scopeLabel(workspace.scope) || 'Workspace'}</TypeChip>
            <span> · {modified}</span>
            <span className="welcome-narrow"> · {plural(elementCount, 'element')}</span>
          </span>
        </span>
      </button>
      <span className="welcome-row-tags" role="group" aria-label={`${elementCount} elements and ${viewCount} views`}>
        <Tag>{plural(elementCount, 'element')}</Tag>
        <Tag>{plural(viewCount, 'view')}</Tag>
      </span>
      <RowMenu
        ariaLabel={`More actions for ${label}`}
        items={[
          { label: 'Rename', icon: <Pencil size={13} />, onSelect: onEdit },
          { label: 'Delete', icon: <Trash2 size={13} />, onSelect: onDelete, danger: true },
        ]}
      />
      <span className="welcome-chev" aria-hidden="true"><ChevronRight size={16} /></span>
    </li>
  )
}

function EmptyCollection({
  onBlankWorkspace,
  onTemplate,
  onImportDSL,
}: {
  onBlankWorkspace: (scope?: BlankScope) => void
  onTemplate: () => void
  onImportDSL: () => void
}) {
  const options: { kind: ElementKind; icon: React.ReactNode; title: string; text: string; onClick: () => void }[] = [
    { kind: 'system', icon: <Box size={15} />, title: 'System workspace', text: 'One product, drawn at context, container and component level.', onClick: () => onBlankWorkspace('softwaresystem') },
    { kind: 'infra', icon: <MapIcon size={15} />, title: 'Landscape workspace', text: 'Several systems and the people who use them.', onClick: () => onBlankWorkspace('landscape') },
    { kind: 'container', icon: <LayoutTemplate size={15} />, title: 'From a template', text: 'Big Bank, Microservices, Monolith or Event-Driven.', onClick: onTemplate },
    { kind: 'external', icon: <FileText size={15} />, title: 'Open a .dsl file', text: 'A Structurizr file you already have.', onClick: onImportDSL },
  ]
  return (
    <section className="welcome-empty" aria-labelledby="welcome-first-workspace">
      <h2 id="welcome-first-workspace">Create the first workspace</h2>
      <p>
        A workspace is one architecture model: its elements, relationships and views, saved as
        one <code>.dsl</code> file in this folder.
      </p>
      <div className="welcome-options">
        {options.map((o) => (
          <button key={o.title} type="button" className="welcome-option" onClick={o.onClick}>
            <TypeIcon kind={o.kind}>{o.icon}</TypeIcon>
            <span className="welcome-option-text">
              <span className="welcome-option-title">{o.title}</span>
              <span className="welcome-option-sub">{o.text}</span>
            </span>
          </button>
        ))}
      </div>
    </section>
  )
}
