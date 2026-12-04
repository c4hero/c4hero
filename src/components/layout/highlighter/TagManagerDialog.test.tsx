import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import TagManagerDialog from './TagManagerDialog'
import { useWorkspaceStore } from '@/store/workspace'
import type { Workspace } from '@/types/model'

function makeWorkspace(): Workspace {
  return {
    name: 'Test',
    model: {
      people: [{ id: 'alice', type: 'person', name: 'Alice', tags: ['Element', 'Person', 'VIP'], properties: {} }],
      softwareSystems: [{ id: 'api', type: 'softwareSystem', name: 'API', tags: ['Element', 'Software System'], properties: {}, containers: [] }],
      relationships: [{ id: 'r1', sourceId: 'alice', destinationId: 'api', description: 'Uses', tags: ['Relationship', 'Sync'], properties: {} }],
      groups: [],
      deploymentEnvironments: [],
    },
    views: {
      systemLandscapeViews: [],
      systemContextViews: [],
      containerViews: [],
      componentViews: [],
      dynamicViews: [],
      deploymentViews: [],
      configuration: { styles: { elements: [], relationships: [{ tag: 'Legacy', dashed: true }] } },
    },
  }
}

const styles = () => useWorkspaceStore.getState().workspace!.views.configuration.styles

beforeEach(() => {
  useWorkspaceStore.getState().loadWorkspace(makeWorkspace())
})

function openRelationshipTab() {
  render(<TagManagerDialog onClose={() => {}} />)
  fireEvent.click(screen.getByRole('tab', { name: 'Relationship styles' }))
}

describe('TagManagerDialog relationship styles', () => {
  it('lists the built-in Relationship tag first, then relationship and styled tags', () => {
    openRelationshipTab()
    expect(screen.getByRole('tab', { name: 'Relationship styles' }).getAttribute('aria-selected')).toBe('true')
    const rows = Array.from(document.querySelectorAll<HTMLElement>('[data-relationship-style-row]')).map((r) => r.dataset.relationshipStyleRow)
    expect(rows).toEqual(['Relationship', 'Legacy', 'Sync'])
  })

  it('writes line, thickness, font size and opacity through updateRelationshipStyle', () => {
    openRelationshipTab()
    fireEvent.change(screen.getByLabelText('Line for Sync'), { target: { value: 'dashed' } })
    expect(styles().relationships.find((s) => s.tag === 'Sync')).toEqual({ tag: 'Sync', dashed: true })

    const undoBefore = useWorkspaceStore.getState().undoStack.length
    const thickness = screen.getByLabelText('Thickness for Sync')
    fireEvent.change(thickness, { target: { value: '3' } })
    fireEvent.change(thickness, { target: { value: '4' } })
    // Nothing is written until the field commits, and then once.
    expect(styles().relationships.find((s) => s.tag === 'Sync')?.thickness).toBeUndefined()
    fireEvent.blur(thickness)
    expect(styles().relationships.find((s) => s.tag === 'Sync')?.thickness).toBe(4)
    expect(useWorkspaceStore.getState().undoStack).toHaveLength(undoBefore + 1)

    const fontSize = screen.getByLabelText('Font size for relationship tag Sync')
    fireEvent.change(fontSize, { target: { value: '500' } })
    fireEvent.keyDown(fontSize, { key: 'Enter' })
    fireEvent.blur(fontSize)
    expect(styles().relationships.find((s) => s.tag === 'Sync')?.fontSize).toBe(72)

    fireEvent.change(screen.getByLabelText('Opacity for relationship tag Sync'), { target: { value: '40' } })
    expect(styles().relationships.find((s) => s.tag === 'Sync')?.opacity).toBe(40)

    // Back to "default" removes the property rather than writing false.
    fireEvent.change(screen.getByLabelText('Line for Sync'), { target: { value: '' } })
    expect(styles().relationships.find((s) => s.tag === 'Sync')?.dashed).toBeUndefined()
  })

  it('stores opacity 100 only where the tag would inherit a lower opacity', () => {
    openRelationshipTab()
    const sync = screen.getByLabelText('Opacity for relationship tag Sync')
    fireEvent.change(sync, { target: { value: '40' } })
    fireEvent.change(sync, { target: { value: '100' } })
    // Nothing lower to override: 100 stays unset, so the file stays clean.
    expect(styles().relationships.find((s) => s.tag === 'Sync')?.opacity).toBeUndefined()

    fireEvent.change(screen.getByLabelText('Opacity for relationship tag Relationship'), { target: { value: '40' } })
    fireEvent.change(sync, { target: { value: '60' } })
    fireEvent.change(sync, { target: { value: '100' } })
    expect(styles().relationships.find((s) => s.tag === 'Sync')?.opacity).toBe(100)
    // The base tag has nothing earlier to override.
    fireEvent.change(screen.getByLabelText('Opacity for relationship tag Relationship'), { target: { value: '100' } })
    expect(styles().relationships.find((s) => s.tag === 'Relationship')?.opacity).toBeUndefined()
  })

  it('shows a line sample that follows the style', () => {
    openRelationshipTab()
    const sample = document.querySelector('[data-relationship-style-row="Legacy"] [data-line-sample] line')!
    expect(sample.getAttribute('stroke-dasharray')).toBe('5 3')
  })

  it('clears a tag’s relationship style without removing the tag', () => {
    openRelationshipTab()
    expect(screen.queryByLabelText('Clear style for Sync')).toBeNull()
    fireEvent.click(screen.getByLabelText('Clear style for Legacy'))
    expect(styles().relationships).toEqual([])
  })

  it('adds a new relationship tag as an empty relationship style', () => {
    openRelationshipTab()
    fireEvent.change(screen.getByLabelText('New relationship tag name'), { target: { value: 'Batch' } })
    fireEvent.keyDown(screen.getByLabelText('New relationship tag name'), { key: 'Enter' })
    expect(styles().relationships.map((s) => s.tag)).toContain('Batch')
    expect(styles().elements.map((s) => s.tag)).not.toContain('Batch')
    // No relationship carries it, so the empty row has to be removable.
    fireEvent.click(screen.getByLabelText('Clear style for Batch'))
    expect(styles().relationships.map((s) => s.tag)).not.toContain('Batch')
    expect(document.querySelector('[data-relationship-style-row="Batch"]')).toBeNull()
  })
})

describe('TagManagerDialog element "More" section', () => {
  function openMore(tag: string) {
    render(<TagManagerDialog onClose={() => {}} />)
    const toggle = screen.getByLabelText(`More styles for ${tag}`)
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
  }

  it('edits stroke width and font size', () => {
    openMore('VIP')
    const width = screen.getByLabelText('Stroke width for VIP')
    fireEvent.change(width, { target: { value: '0' } })
    fireEvent.blur(width)
    expect(styles().elements.find((s) => s.tag === 'VIP')?.strokeWidth).toBe(1)

    const size = screen.getByLabelText('Font size for VIP')
    fireEvent.change(size, { target: { value: '18' } })
    fireEvent.blur(size)
    expect(styles().elements.find((s) => s.tag === 'VIP')?.fontSize).toBe(18)

    // Blank means inherit.
    fireEvent.change(size, { target: { value: '' } })
    fireEvent.blur(size)
    expect(styles().elements.find((s) => s.tag === 'VIP')?.fontSize).toBeUndefined()
  })

  it('embeds a small image file as the icon and previews it', async () => {
    openMore('VIP')
    const input = document.querySelector<HTMLInputElement>('input[data-icon-file-input="VIP"]')!
    const file = new File([new Uint8Array([137, 80, 78, 71])], 'db.png', { type: 'image/png' })
    fireEvent.change(input, { target: { files: [file] } })
    await waitFor(() => expect(styles().elements.find((s) => s.tag === 'VIP')?.icon).toMatch(/^data:image\/png;base64,/))
    expect(document.querySelector('[data-style-more="VIP"] img[data-icon-preview]')).not.toBeNull()

    fireEvent.click(screen.getByLabelText('Clear icon for VIP'))
    expect(styles().elements.find((s) => s.tag === 'VIP')?.icon).toBeUndefined()
  })

  it('refuses an icon file over the size guard', () => {
    openMore('VIP')
    const input = document.querySelector<HTMLInputElement>('input[data-icon-file-input="VIP"]')!
    const big = new File([new Uint8Array(70 * 1024)], 'huge.png', { type: 'image/png' })
    fireEvent.change(input, { target: { files: [big] } })
    expect(screen.getByRole('alert').textContent).toContain('under 64 KB')
    expect(styles().elements.find((s) => s.tag === 'VIP')?.icon).toBeUndefined()
  })

  it('keeps a typed icon URL and says c4hero will not draw it', () => {
    openMore('VIP')
    const url = screen.getByLabelText('Icon URL for VIP')
    fireEvent.change(url, { target: { value: 'https://example.com/icon.png' } })
    fireEvent.blur(url)
    expect(styles().elements.find((s) => s.tag === 'VIP')?.icon).toBe('https://example.com/icon.png')
    expect(screen.getByText(/c4hero draws embedded images only/)).toBeTruthy()
  })
})
