// "From your code" in the assistant: key-less, inert until a folder is picked,
// reviewed row by row, applied as one undoable change, and explained (not
// broken) where the File System Access API is missing.

import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { useWorkspaceStore } from '@/store/workspace'
import { useAiSettingsStore } from '@/store/ai-settings'
import { makeWorkspace } from '@/lib/ai/testFixture'
import { POLYGLOT_REPO } from '@/lib/testing/repoScanFixtures'
import { fakeDirectoryHandle } from '@/lib/testing/fakeDirectoryHandle'
import { serializeDSL, parseDSL } from '@/lib/dsl'
import { flattenElements } from '@/lib/ai'
import { ScanBody } from './ScanBody'
import AiPanel from './AiPanel'
import { clearAiSession } from './sessionCache'

function stubPicker(files: Record<string, string> = POLYGLOT_REPO) {
  const picker = vi.fn(async () => fakeDirectoryHandle('acme-shop', files))
  vi.stubGlobal('showDirectoryPicker', picker)
  return picker
}

function ws() { return useWorkspaceStore.getState().workspace! }
function findSystem(name: string) { return ws().model.softwareSystems.find((s) => s.name === name) }

beforeEach(() => {
  clearAiSession()
  useWorkspaceStore.getState().loadWorkspace(makeWorkspace())
  useWorkspaceStore.setState({ undoStack: [], redoStack: [] })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  delete (window as unknown as Record<string, unknown>).showDirectoryPicker
})

describe('ScanBody', () => {
  it('explains instead of breaking where folder access is missing', () => {
    render(<ScanBody workspace={ws()} />)
    expect(screen.getByText(/only Chromium-based browsers/)).toBeTruthy()
    expect(screen.queryByTestId('scan-pick')).toBeNull()
  })

  it('asks for a workspace first', () => {
    stubPicker()
    render(<ScanBody workspace={null} />)
    expect(screen.getByText(/Open or create a workspace first/)).toBeTruthy()
  })

  it('is inert until a folder is picked; a cancelled picker changes nothing', async () => {
    const picker = vi.fn(async () => { throw new DOMException('cancelled', 'AbortError') })
    vi.stubGlobal('showDirectoryPicker', picker)
    const before = ws()
    render(<ScanBody workspace={before} />)
    expect(screen.queryByTestId('scan-report')).toBeNull()
    fireEvent.click(screen.getByTestId('scan-pick'))
    await waitFor(() => expect(picker).toHaveBeenCalledWith({ mode: 'read' }))
    expect(screen.queryByTestId('scan-report')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(ws()).toBe(before)
  })

  it('scans, shows the evidence, applies the selected rows as one undo entry, and undoes', async () => {
    stubPicker()
    const { rerender } = render(<ScanBody workspace={ws()} />)
    fireEvent.click(screen.getByTestId('scan-pick'))
    const report = await screen.findByTestId('scan-report')
    expect(within(report).getByText(/Read 13 manifests/)).toBeTruthy()
    expect(within(report).getByText(/No AI used, 0 tokens/)).toBeTruthy()
    expect(within(report).getByText(/1 matched \.gitignore · 2 ignored folder/)).toBeTruthy()

    // Libraries are listed but unticked; relationships to them are disabled.
    expect((screen.getByRole('checkbox', { name: /^Gateway\sContainer/ }) as HTMLInputElement).checked).toBe(true)
    expect((screen.getByRole('checkbox', { name: /^ui\sContainer/ }) as HTMLInputElement).checked).toBe(false)
    expect((screen.getByRole('checkbox', { name: /^web → ui/ }) as HTMLInputElement).disabled).toBe(true)
    // Untick Stripe: its relationship goes with it.
    fireEvent.click(screen.getByRole('checkbox', { name: /^Stripe/ }))
    expect((screen.getByRole('checkbox', { name: /^web → Stripe/ }) as HTMLInputElement).disabled).toBe(true)

    const undoBefore = useWorkspaceStore.getState().undoStack.length
    fireEvent.click(screen.getByTestId('scan-apply'))
    expect(useWorkspaceStore.getState().undoStack.length).toBe(undoBefore + 1)

    const sys = findSystem('acme-shop')!
    expect(sys.containers.map((c) => c.name)).toEqual([
      'web', 'Gateway', 'orders', 'api', 'billing', 'acme-worker', 'PostgreSQL', 'Redis', 'Apache Kafka',
    ])
    const web = sys.containers.find((c) => c.name === 'web')!
    expect(web.technology).toBe('TypeScript, Next.js')
    expect(web.properties['c4hero.path']).toBe('apps/web')
    expect(sys.containers.find((c) => c.name === 'PostgreSQL')!.tags).toContain('Database')
    expect(sys.containers.find((c) => c.name === 'Apache Kafka')!.tags).toContain('Queue')
    expect(findSystem('Stripe')).toBeUndefined()
    // The original model is untouched.
    expect(findSystem('Shop')!.containers.map((c) => c.id)).toEqual(['web', 'db'])

    // What was applied drops out of the proposal; what wasn't stays offered.
    rerender(<ScanBody workspace={ws()} />)
    expect(screen.getByText(/changes applied/)).toBeTruthy()
    expect(screen.queryByRole('checkbox', { name: /^Gateway\sContainer/ })).toBeNull()
    expect(screen.getByRole('checkbox', { name: /^Stripe/ })).toBeTruthy()
    expect(screen.getByText('Already in the model')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /Undo/ }))
    expect(findSystem('acme-shop')).toBeUndefined()
  })

  it('saves to DSL that keeps the code locations', async () => {
    stubPicker()
    render(<ScanBody workspace={ws()} />)
    fireEvent.click(screen.getByTestId('scan-pick'))
    await screen.findByTestId('scan-report')
    fireEvent.click(screen.getByTestId('scan-apply'))
    const dsl = serializeDSL(ws())
    expect(dsl).toContain('"c4hero.path" "services/api"')
    const back = parseDSL(dsl)
    expect(back.errors).toEqual([])
    const api = flattenElements(back.workspace).find((e) => e.name === 'api')!
    const apiEl = back.workspace.model.softwareSystems.flatMap((s) => s.containers).find((c) => c.id === api.id)!
    expect(apiEl.properties['c4hero.path']).toBe('services/api')
  })

  it('a rescan of an applied repository proposes nothing new', async () => {
    stubPicker()
    const { rerender } = render(<ScanBody workspace={ws()} />)
    fireEvent.click(screen.getByTestId('scan-pick'))
    await screen.findByTestId('scan-report')
    // Take everything, libraries and tools included.
    for (const name of [/^ui\sContainer/, /^Shared\sContainer/, /^common\sContainer/, /^adminer\sContainer/]) fireEvent.click(screen.getByRole('checkbox', { name }))
    fireEvent.click(screen.getByTestId('scan-apply'))
    rerender(<ScanBody workspace={ws()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Scan another folder' }))
    await waitFor(() => expect(screen.getByText(/Everything this scan found is already in the model/)).toBeTruthy())
    expect(screen.queryByTestId('scan-apply')).toBeNull()
  })

  it('reports an unreadable folder', async () => {
    vi.stubGlobal('showDirectoryPicker', vi.fn(async () => ({ name: 'x', kind: 'directory', values: () => { throw new Error('boom') } })))
    render(<ScanBody workspace={ws()} />)
    fireEvent.click(screen.getByTestId('scan-pick'))
    // The walk reports an unreadable root rather than failing the scan.
    expect(await screen.findByText(/1 could not be read/)).toBeTruthy()
    expect(screen.getByText(/No manifests here describe a deployable unit/)).toBeTruthy()
  })

  it('lets the user pick the target system', async () => {
    stubPicker()
    render(<ScanBody workspace={ws()} />)
    fireEvent.click(screen.getByTestId('scan-pick'))
    await screen.findByTestId('scan-report')
    fireEvent.change(screen.getByRole('combobox', { name: /Software system/ }), { target: { value: 'shop' } })
    fireEvent.click(screen.getByTestId('scan-apply'))
    expect(findSystem('acme-shop')).toBeUndefined()
    expect(findSystem('Shop')!.containers.map((c) => c.name)).toContain('Gateway')
  })
})

describe('AiPanel — From your code without a key', () => {
  beforeEach(() => {
    useAiSettingsStore.getState().setApiKey('')
  })

  it('is reachable from the BYOK welcome and back', () => {
    render(<AiPanel onClose={() => {}} />)
    fireEvent.click(screen.getByTestId('byok-scan'))
    expect(screen.getByText('Propose containers from a repository')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /From your code/ }))
    expect(screen.getByText('Bring your own key')).toBeTruthy()
  })

  it('opens straight to the scan from the command palette deep-link', async () => {
    useWorkspaceStore.getState().setAiPanelOpen(true, 'scan')
    render(<AiPanel onClose={() => {}} />)
    expect(screen.getByText('Propose containers from a repository')).toBeTruthy()
    await waitFor(() => expect(useWorkspaceStore.getState().aiPanelFeature).toBeNull())
  })
})
