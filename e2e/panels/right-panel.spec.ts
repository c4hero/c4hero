import { test, expect } from '../fixtures/workspace'

test.describe('Right Panel', () => {
  test('shows element properties when node selected', async ({ workspace }) => {
    await workspace.loadSample()
    await workspace.clickNode('Personal Banking Customer')
    await expect(workspace.page.getByTestId('element-status')).toBeVisible()
  })

  test('shows status dropdown', async ({ workspace }) => {
    await workspace.loadSample()
    await workspace.clickNode('Personal Banking Customer')
    await expect(workspace.page.getByTestId('element-status')).toBeVisible()
  })

  test('shows owner field', async ({ workspace }) => {
    await workspace.loadSample()
    await workspace.clickNode('Personal Banking Customer')
    await expect(workspace.page.getByPlaceholder('e.g. Team Alpha')).toBeVisible()
  })

  test('shows URL field', async ({ workspace }) => {
    await workspace.loadSample()
    await workspace.clickNode('Personal Banking Customer')
    await expect(workspace.page.getByPlaceholder('https://...')).toBeVisible()
  })

  test('shows "appears in views" section', async ({ workspace }) => {
    await workspace.loadSample()
    await workspace.clickNode('Personal Banking Customer')
    await expect(workspace.page.getByText('Appears in views').first()).toBeVisible()
  })

  test('inspector stays hidden when nothing is selected', async ({ workspace }) => {
    await workspace.loadSample()
    await workspace.page.locator('.react-flow__pane').click({ position: { x: 10, y: 10 } })
    await expect(workspace.page.getByLabel('Element properties')).toHaveCount(0)
  })

  test('multi-select mode hides the inspector until it is turned off', async ({ workspace }) => {
    await workspace.loadSample()
    await workspace.clickNode('Personal Banking Customer')
    await expect(workspace.page.getByLabel('Element properties')).toHaveCSS('pointer-events', 'auto')

    await workspace.page.getByRole('button', { name: /Multi-select/ }).click()
    await expect(workspace.page.getByLabel('Element properties')).toHaveCount(0)

    await workspace.page.getByRole('button', { name: /Multi-select/ }).click()
    await expect(workspace.page.getByLabel('Element properties')).toHaveCSS('pointer-events', 'auto')
  })

  test('relationship controls stay neutral by default and can be reset to defaults', async ({ workspace }) => {
    await workspace.loadSample()
    await workspace.clickRelationship()

    const defaultInteraction = workspace.page.getByRole('button', { name: 'Interaction style: Default' })
    const asyncInteraction = workspace.page.getByRole('button', { name: 'Interaction style: Asynchronous' })
    const defaultLineStyle = workspace.page.getByRole('button', { name: 'Line style: Default' })
    const straightLineStyle = workspace.page.getByRole('button', { name: 'Line style: Straight' })

    await expect(defaultInteraction).toHaveAttribute('aria-pressed', 'true')
    await expect(asyncInteraction).toHaveAttribute('aria-pressed', 'false')
    await expect(defaultLineStyle).toHaveAttribute('aria-pressed', 'true')
    await expect(straightLineStyle).toHaveAttribute('aria-pressed', 'false')

    await asyncInteraction.click()
    await straightLineStyle.click()
    let current = await workspace.getWorkspace()
    let relationship = current?.model.relationships.find((item) => item.interactionStyle === 'Asynchronous')
    expect(relationship?.lineStyle).toBe('Straight')

    await defaultInteraction.click()
    await defaultLineStyle.click()

    current = await workspace.getWorkspace()
    relationship = current?.model.relationships.find((item) => item.id === relationship?.id)
    expect(relationship?.interactionStyle).toBeUndefined()
    expect(relationship?.lineStyle).toBeUndefined()
  })

  test('relationship status sets, renders on canvas, highlights, persists in DSL, and clears', async ({ workspace }) => {
    await workspace.loadSample()
    const page = workspace.page
    await workspace.clickRelationship()

    const statusGroup = page.getByTestId('relationship-status')
    await expect(statusGroup).toBeVisible()
    await expect(statusGroup.getByRole('button', { name: 'Status: Not set', exact: true })).toHaveAttribute('aria-pressed', 'true')

    // Set built-in Deprecated status
    await statusGroup.getByRole('button', { name: 'Status: Deprecated', exact: true }).click()
    await expect(statusGroup.getByRole('button', { name: 'Status: Deprecated', exact: true })).toHaveAttribute('aria-pressed', 'true')

    // Status dot renders on the canvas edge
    const edgeDot = page.getByTestId('relationship-status-dot').first()
    await expect(edgeDot).toBeVisible()
    await expect(edgeDot).toHaveAttribute('data-status', 'Deprecated')

    // Highlighter bar Status facet lists Deprecated and highlights matching edge
    await page.getByTestId('highlighter-segment-status').click()
    const statusDialog = page.getByRole('dialog', { name: /Highlight by Status/ })
    const deprecatedChip = statusDialog.getByRole('button', { name: /^Deprecated\b/ })
    await expect(deprecatedChip).toBeVisible()
    await deprecatedChip.click()
    await expect(page.locator('.react-flow__edge.c4-edge-highlighted')).toHaveCount(1)

    // Clear highlighter and verify DSL contains c4hero.status on the relationship
    await statusDialog.getByRole('button', { name: 'Clear', exact: true }).click()
    await page.keyboard.press('Escape')
    const current = await workspace.getWorkspace()
    expect(current?.model.relationships.some((r) => r.status === 'Deprecated')).toBe(true)

    // Open DSL code pane to confirm serialized c4hero.status property
    await page.getByRole('button', { name: /Big Bank plc/ }).click()
    await page.getByRole('button', { name: 'Edit as DSL' }).click()
    const editor = page.locator('[data-code-pane-editor] .cm-content')
    await expect(editor).toBeVisible()
    await expect(editor).toContainText('"c4hero.status" "Deprecated"')
    await page.getByRole('button', { name: 'Close DSL pane' }).click()

    // Clear status back to Not set
    await workspace.clickRelationship()
    await page.getByTestId('relationship-status').getByRole('button', { name: 'Status: Not set', exact: true }).click()
    await expect(page.getByTestId('relationship-status-dot')).toHaveCount(0)
  })
})
