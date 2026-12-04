import { render, waitFor } from '@testing-library/react'
import { addRecentFolder, getRecentFolders, updateRecentFolderStats } from '@/lib/fileIO'
import WelcomeScreen from './WelcomeScreen'

const NOW = Date.now()
const FIVE_DAYS_AGO = NOW - 5 * 24 * 60 * 60 * 1000

// An open collection holding two workspaces, one of them edited just now.
const dir = {
  name: 'platform',
  kind: 'directory',
  async *entries() {
    yield ['a.dsl', { kind: 'file' }]
    yield ['b.dsl', { kind: 'file' }]
    yield ['notes.md', { kind: 'file' }]
  },
  getFileHandle: async (name: string) => ({
    getFile: async () => ({ lastModified: name === 'a.dsl' ? NOW : FIVE_DAYS_AGO }),
  }),
}

vi.mock('@/lib/fileIO', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/lib/fileIO')>()
  return { ...mod, readTextFileWithLimit: vi.fn().mockResolvedValue('workspace {\n}\n') }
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
  })
})
