import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import StartupView from './StartupView'

const hasFolderAccessMock = vi.hoisted(() => vi.fn(() => true))
vi.mock('@/lib/folderIO', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/lib/folderIO')>()
  return { ...mod, hasFolderAccess: hasFolderAccessMock }
})

function makeCallbacks() {
  return {
    onCreateCollection: vi.fn(),
    onOpenCollection: vi.fn(),
    onOpenRecent: vi.fn(),
    onRemoveRecent: vi.fn(),
    onOpenFile: vi.fn(),
    onImportForeign: vi.fn(),
    onOpenTemplate: vi.fn(),
  }
}

type Folder = Parameters<typeof StartupView>[0]['recentFolders'][number]

function renderView(recentFolders: Folder[]) {
  const cb = makeCallbacks()
  render(<StartupView {...cb} recentFolders={recentFolders} />)
  return cb
}

const HOUR = 60 * 60 * 1000

beforeEach(() => {
  localStorage.clear()
  hasFolderAccessMock.mockReturnValue(true)
})

describe('StartupView first run', () => {
  it('offers three ways to start: a collection, an example, or a file', () => {
    const cb = renderView([])
    expect(screen.getByRole('heading', { level: 1, name: /Diagram your architecture/ })).toBeTruthy()
    expect(screen.getByRole('heading', { level: 2, name: 'Start a collection' })).toBeTruthy()
    expect(screen.getByRole('heading', { level: 2, name: 'Explore an example' })).toBeTruthy()
    expect(screen.getByRole('heading', { level: 2, name: 'Bring a diagram' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /New collection/ }))
    expect(cb.onCreateCollection).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: /Open collection/ }))
    expect(cb.onOpenCollection).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: /Open a \.dsl file/ }))
    expect(cb.onOpenFile).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: 'Import PlantUML or Mermaid' }))
    expect(cb.onImportForeign).toHaveBeenCalledOnce()
  })

  it('opens each example unsaved', () => {
    const cb = renderView([])
    const examples = screen.getByRole('region', { name: 'Explore an example' })
    expect(within(examples).getAllByRole('listitem')).toHaveLength(4)
    fireEvent.click(within(examples).getByRole('button', { name: /Big Bank/ }))
    expect(cb.onOpenTemplate).toHaveBeenCalledWith('big-bank.dsl')
    fireEvent.click(within(examples).getByRole('button', { name: /Event-Driven/ }))
    expect(cb.onOpenTemplate).toHaveBeenCalledWith('event-driven.dsl')
  })

  it('lists what c4hero saves and under which licence', () => {
    renderView([])
    expect(screen.getByText('plain-text .dsl')).toBeTruthy()
    expect(screen.getByText('Apache-2.0')).toBeTruthy()
  })

  it('disables collections without folder access but keeps files and examples', () => {
    hasFolderAccessMock.mockReturnValue(false)
    const cb = renderView([])
    expect((screen.getByRole('button', { name: /New collection/ }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: /Open collection/ }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText(/This browser can’t open folders/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Open a \.dsl file/ }))
    expect(cb.onOpenFile).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: /Monolith/ }))
    expect(cb.onOpenTemplate).toHaveBeenCalledWith('monolith.dsl')
  })

  it('keeps the first-run page even with recents when folder access is gone', () => {
    hasFolderAccessMock.mockReturnValue(false)
    renderView([{ name: 'payments', path: 'payments' }])
    expect(screen.queryByRole('heading', { name: 'Welcome back' })).toBeNull()
    expect(screen.getByRole('heading', { level: 1, name: /Diagram your architecture/ })).toBeTruthy()
  })
})

describe('StartupView home', () => {
  const folders: Folder[] = [
    { name: 'platform-architecture', path: 'platform-architecture', displayName: 'Platform Architecture', workspaceCount: 5, lastModified: Date.now() - 2 * HOUR },
    { name: 'payments-sandbox', path: 'payments-sandbox', workspaceCount: 0 },
    { name: 'legacy', path: 'legacy', openedAt: new Date(Date.now() - 3 * HOUR).toISOString() },
  ]

  it('welcomes back and lists recent collections with what each holds', () => {
    renderView(folders)
    expect(screen.getByRole('heading', { level: 1, name: 'Welcome back' })).toBeTruthy()
    expect(screen.getByText('3 collections')).toBeTruthy()
    expect(screen.getByText('Platform Architecture')).toBeTruthy()
    expect(screen.getByText('platform-architecture/')).toBeTruthy()
    expect(screen.getByText('5 workspaces')).toBeTruthy()
    expect(screen.getByText('edited 2h ago')).toBeTruthy()
    expect(screen.getByText('empty')).toBeTruthy()
    expect(screen.getByText('opened 3h ago')).toBeTruthy()
  })

  it('lists every recent collection it counts', () => {
    renderView(Array.from({ length: 10 }, (_, i) => ({ name: `c${i}`, path: `c${i}` })))
    expect(screen.getByText('10 collections')).toBeTruthy()
    expect(screen.getAllByRole('listitem')).toHaveLength(10)
  })

  it('opens a collection from its row', () => {
    const cb = renderView(folders)
    fireEvent.click(screen.getByRole('button', { name: /^Platform Architecture/ }))
    expect(cb.onOpenRecent).toHaveBeenCalledWith('platform-architecture')
  })

  it('removes a collection from recents through its menu', () => {
    const cb = renderView(folders)
    fireEvent.click(screen.getByRole('button', { name: 'More actions for Platform Architecture' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove from recents' }))
    expect(cb.onRemoveRecent).toHaveBeenCalledWith('platform-architecture')
    expect(cb.onOpenRecent).not.toHaveBeenCalled()
  })

  it('creates, opens and imports from the header actions', () => {
    const cb = renderView(folders)
    fireEvent.click(screen.getByRole('button', { name: /New collection/ }))
    expect(cb.onCreateCollection).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: 'Open collection' }))
    expect(cb.onOpenCollection).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: 'Import PlantUML or Mermaid' }))
    expect(cb.onImportForeign).toHaveBeenCalledOnce()
  })
})
