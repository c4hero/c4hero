import { render, screen, fireEvent } from '@testing-library/react'
import { useWorkspaceStore } from '@/store/workspace'
import { saveToLocalStorage } from '@/lib/fileIO'
import { createBlankWorkspace, createMonolithTemplate } from '@/lib/templates'
import WelcomeScreen from './WelcomeScreen'

const router = vi.hoisted(() => ({ search: '', navigate: vi.fn() }))

vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>()
  return {
    ...actual,
    useNavigate: () => router.navigate,
    useLocation: () => ({ pathname: '/', search: router.search, hash: '', state: null, key: 'default' }),
    useParams: () => ({}),
  }
})

vi.mock('@/lib/folderIO', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/lib/folderIO')>()
  return { ...mod, hasFolderAccess: () => false, getCurrentDirHandle: () => null }
})

function openLink(search: string) {
  router.search = search
  render(<WelcomeScreen initialView="startup" />)
  return useWorkspaceStore.getState()
}

beforeEach(() => {
  localStorage.clear()
  router.navigate.mockReset()
  useWorkspaceStore.getState().closeWorkspace()
})

describe('WelcomeScreen example links (TEA-421)', () => {
  it('opens the named example unsaved on its first view', () => {
    const s = openLink('?example=microservices')
    expect(s.workspace?.name).toBe('Microservices Architecture')
    expect(s.activeWorkspaceFilename).toBeNull()
    expect(s.activeViewKey).toBe('SystemLandscape')
    expect(s.rendererMode).toBe('diagram')
  })

  it('opens on the named view', () => {
    const s = openLink('?example=big-bank&view=Components')
    expect(s.activeViewKey).toBe('Components')
  })

  it('opens an unknown view on the default view', () => {
    const s = openLink('?example=monolith&view=Nowhere')
    expect(s.workspace).not.toBeNull()
    expect(s.activeViewKey).toBe('SystemLandscape')
  })

  it('turns Zoom on with zoom=1', () => {
    const s = openLink('?example=event-driven&view=Containers&zoom=1')
    expect(s.activeViewKey).toBe('Containers')
    expect(s.rendererMode).toBe('zoom')
  })

  it('ignores zoom=1 on a view where Zoom does not apply', () => {
    const s = openLink('?example=microservices&view=PlaceOrder&zoom=1')
    expect(s.activeViewKey).toBe('PlaceOrder')
    expect(s.rendererMode).toBe('diagram')
  })

  it('falls back to the first run for an unknown name, clearing the query in place', () => {
    const s = openLink('?example=nope')
    expect(s.workspace).toBeNull()
    expect(screen.getByRole('heading', { level: 1, name: /Diagram your architecture/ })).toBeTruthy()
    expect(router.navigate).toHaveBeenCalledWith('/', { replace: true })
  })

  it('does nothing without a link', () => {
    const s = openLink('')
    expect(s.workspace).toBeNull()
    expect(router.navigate).not.toHaveBeenCalled()
  })

  it('opens without asking when the kept diagram is an untouched example', () => {
    saveToLocalStorage(createMonolithTemplate())
    const s = openLink('?example=microservices')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(s.workspace?.name).toBe('Microservices Architecture')
  })

  it('asks before opening over a kept diagram that may hold unsaved work', () => {
    const mine = createBlankWorkspace()
    mine.name = 'Payments'
    saveToLocalStorage(mine)
    openLink('?example=big-bank&view=Containers')

    const dialog = screen.getByRole('dialog', { name: 'Open the Big Bank example?' })
    expect(dialog.textContent).toContain('“Payments”')
    expect(useWorkspaceStore.getState().workspace).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Open example' }))
    const s = useWorkspaceStore.getState()
    expect(s.workspace?.name).toBe('Big Bank plc')
    expect(s.activeViewKey).toBe('Containers')
  })

  it('keeps the kept diagram and clears the query when the visitor says not now', () => {
    const mine = createBlankWorkspace()
    mine.name = 'Payments'
    saveToLocalStorage(mine)
    openLink('?example=big-bank')

    fireEvent.click(screen.getByRole('button', { name: 'Not now' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(useWorkspaceStore.getState().workspace).toBeNull()
    expect(router.navigate).toHaveBeenCalledWith('/', { replace: true })
    expect(JSON.parse(localStorage.getItem('c4hero_crash_recovery') ?? '{}').name).toBe('Payments')
  })

  it('Escape is the same as not now', () => {
    const mine = createBlankWorkspace()
    saveToLocalStorage(mine)
    openLink('?example=big-bank')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(useWorkspaceStore.getState().workspace).toBeNull()
  })
})
