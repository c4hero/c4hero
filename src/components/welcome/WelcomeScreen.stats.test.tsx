import { render, waitFor } from '@testing-library/react'
import { addRecentFolder, getRecentFolders, readTextFileWithLimit, updateRecentFolderStats } from '@/lib/fileIO'
import WelcomeScreen from './WelcomeScreen'

const NOW = Date.now()
const FIVE_DAYS_AGO = NOW - 5 * 24 * 60 * 60 * 1000

// An open collection holding two workspaces, one of them edited just now.
const dir = {
  name: 'platform',
  kind: 'directory',
  async *entries() {
    yield ['a.dsl', { kind: 'file', getFile: async () => ({ lastModified: NOW }) }]
    yield ['b.dsl', { kind: 'file', getFile: async () => ({ lastModified: FIVE_DAYS_AGO }) }]
    yield ['notes.md', { kind: 'file', getFile: async () => ({ lastModified: NOW + 1 }) }]
  },
}

vi.mock('@/lib/fileIO', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/lib/fileIO')>()
  return { ...mod, readTextFileWithLimit: vi.fn() }
})

vi.mock('@/lib/folderIO', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/lib/folderIO')>()
  return {
    ...mod,
    hasFolderAccess: () => true,
    getCurrentDirHandle: () => dir as unknown as FileSystemDirectoryHandle,
    filterValidRecentFolders: async (names: string[]) => names,
  }
})

beforeEach(() => {
  localStorage.clear()
})

describe('WelcomeScreen recent collection stats', () => {
  it('refreshes the open collection\'s stats when the start screen is shown', async () => {
    addRecentFolder({ name: 'platform', path: 'platform' })
    updateRecentFolderStats('platform', { workspaceCount: 1, lastModified: FIVE_DAYS_AGO })

    render(<WelcomeScreen initialView="startup" />)

    await waitFor(() => {
      const [folder] = getRecentFolders()
      expect(folder.workspaceCount).toBe(2)
      expect(folder.lastModified).toBe(NOW)
    })
    // The count and the time come from the directory listing alone.
    expect(readTextFileWithLimit).not.toHaveBeenCalled()
  })
})
