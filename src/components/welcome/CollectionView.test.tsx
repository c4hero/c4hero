import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import CollectionView from './CollectionView'
import type { FolderWorkspace } from './WelcomeLeaves'

function makeCallbacks() {
  return {
    onOpenWorkspace: vi.fn(),
    onRenameWorkspace: vi.fn(),
    onDeleteWorkspace: vi.fn(),
    onBlankWorkspace: vi.fn(),
    onImportDSL: vi.fn(),
    onTemplate: vi.fn(),
    onOpenCollection: vi.fn(),
    onCreateCollection: vi.fn(),
    onRenameCollection: vi.fn(),
    onOpenRecent: vi.fn(),
    onBack: vi.fn(),
  }
}

const dirHandle = { name: 'acme-arch' } as unknown as FileSystemDirectoryHandle

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

const workspaces: FolderWorkspace[] = [
  { name: 'api-gateway.dsl', scope: 'softwaresystem', elementCount: 6, viewCount: 2, modifiedAt: Date.now() - 3 * HOUR },
  { name: 'big_picture.dsl', scope: 'landscape', elementCount: 12, viewCount: 3, modifiedAt: Date.now() - 2 * DAY },
  { name: 'scratch.dsl', modifiedAt: Date.now() - 60 * 1000 },
]

const recentFolders = [
  { name: 'acme-arch', path: 'acme-arch', displayName: 'Acme Architecture' },
  { name: 'payments', path: 'payments', displayName: 'Payments' },
]

function renderView(overrides: Partial<Parameters<typeof CollectionView>[0]> = {}) {
  const cb = makeCallbacks()
  render(
    <CollectionView
      dirHandle={dirHandle}
      workspaces={workspaces}
      recentFolders={recentFolders}
      {...cb}
      {...overrides}
    />
  )
  return cb
}

beforeEach(() => {
  localStorage.clear()
})

describe('CollectionView', () => {
  it('heads the page with the workspace count and folder', () => {
    renderView()
    expect(screen.getByRole('heading', { level: 1, name: 'Workspaces' })).toBeTruthy()
    expect(screen.getByText(/3 workspaces in/)).toBeTruthy()
    expect(screen.getByText('acme-arch/')).toBeTruthy()
  })

  it('renders a row per workspace with scope, stats and edit time', () => {
    renderView()
    expect(screen.getByText('api gateway')).toBeTruthy()
    expect(screen.getByText('big picture')).toBeTruthy()
    expect(screen.getByText('scratch')).toBeTruthy()
    expect(screen.getByText('System')).toBeTruthy()
    expect(screen.getByText('Landscape')).toBeTruthy()
    expect(screen.getByText('Workspace')).toBeTruthy()
    expect(screen.getByLabelText('6 elements and 2 views')).toBeTruthy()
    expect(screen.getByText(/edited 3h ago/)).toBeTruthy()
    expect(screen.getByText(/edited 2d ago/)).toBeTruthy()
    expect(screen.getByText(/edited just now/)).toBeTruthy()
  })

  it('shows "ready to edit" when a workspace has no modification time', () => {
    renderView({ workspaces: [{ name: 'fresh.dsl' }] })
    expect(screen.getByText(/ready to edit/)).toBeTruthy()
  })

  it('opens a workspace from its row', () => {
    const cb = renderView()
    fireEvent.click(screen.getByRole('button', { name: /^api gateway/ }))
    expect(cb.onOpenWorkspace).toHaveBeenCalledWith('api-gateway.dsl')
  })

  it('filters workspaces by search', () => {
    renderView()
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search workspaces' }), { target: { value: 'big' } })
    expect(screen.getByText('big picture')).toBeTruthy()
    expect(screen.queryByText('api gateway')).toBeNull()
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search workspaces' }), { target: { value: 'zzz' } })
    expect(screen.getByText(/No workspaces match/)).toBeTruthy()
  })

  it('renames and deletes through the row menu', () => {
    const cb = renderView()
    fireEvent.click(screen.getByRole('button', { name: 'More actions for api gateway' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
    expect(cb.onDeleteWorkspace).toHaveBeenCalledWith('api-gateway.dsl')
    expect(cb.onOpenWorkspace).not.toHaveBeenCalled()
  })

  it('renames a workspace through the row menu and edit dialog', () => {
    const cb = renderView()
    fireEvent.click(screen.getByRole('button', { name: 'More actions for api gateway' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }))
    fireEvent.change(screen.getByDisplayValue('api gateway'), { target: { value: 'edge proxy' } })
    fireEvent.click(screen.getByText('Save'))
    expect(cb.onRenameWorkspace).toHaveBeenCalledWith('api-gateway.dsl', 'edge proxy')
    expect(screen.queryByText('Edit Workspace')).toBeNull()
    expect(cb.onOpenWorkspace).not.toHaveBeenCalled()
  })

  it('switches between recent collections and opens or creates others', () => {
    const cb = renderView()
    const nav = screen.getByRole('navigation', { name: 'Collections' })
    expect(nav.querySelector('[aria-current="page"]')?.textContent).toContain('Acme Architecture')
    fireEvent.click(screen.getByRole('button', { name: 'Payments' }))
    expect(cb.onOpenRecent).toHaveBeenCalledWith('payments')
    fireEvent.click(screen.getByRole('button', { name: 'Open collection' }))
    expect(cb.onOpenCollection).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: 'New collection' }))
    expect(cb.onCreateCollection).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: 'Collection actions for Acme Architecture' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename collection' }))
    expect(cb.onRenameCollection).toHaveBeenCalledOnce()
  })

  it('creates a new workspace from the header', () => {
    const cb = renderView()
    fireEvent.click(screen.getByRole('button', { name: 'New Workspace' }))
    expect(cb.onBlankWorkspace).toHaveBeenCalledOnce()
  })

  it('offers four ways to create the first workspace when the collection is empty', () => {
    const cb = renderView({ workspaces: [] })
    expect(screen.getByText(/has no workspaces yet/)).toBeTruthy()
    expect(screen.getByRole('heading', { level: 2, name: 'Create the first workspace' })).toBeTruthy()
    expect(screen.queryByRole('searchbox')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /System workspace/ }))
    expect(cb.onBlankWorkspace).toHaveBeenLastCalledWith('softwaresystem')
    fireEvent.click(screen.getByRole('button', { name: /Landscape workspace/ }))
    expect(cb.onBlankWorkspace).toHaveBeenLastCalledWith('landscape')
    fireEvent.click(screen.getByRole('button', { name: /From a template/ }))
    expect(cb.onTemplate).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: /Open a \.dsl file/ }))
    expect(cb.onImportDSL).toHaveBeenCalledOnce()
  })

  it('hides the new-workspace action without a directory handle', () => {
    renderView({ dirHandle: null })
    expect(screen.queryByRole('button', { name: 'New Workspace' })).toBeNull()
  })

  it('goes back to the start screen from the logo', () => {
    const cb = renderView()
    fireEvent.click(screen.getByRole('button', { name: 'Back to start' }))
    expect(cb.onBack).toHaveBeenCalledOnce()
  })
})
