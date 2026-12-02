import { test, expect } from '../fixtures/workspace'

const FLOW_DSL = `workspace "OrderFlow" {
  model {
    customer = person "Customer"
    shop = softwareSystem "Web Shop" {
      web = container "Storefront"
      api = container "Order API"
      db = container "Orders DB"
      mailer = container "Mailer"
      web -> api "Submits order"
      api -> db "Persists order"
      api -> mailer "Queues receipt"
    }
    customer -> web "Opens checkout"
  }
  views {
    systemLandscape landscape "Landscape" {
      include *
      autolayout lr
    }
    dynamic shop "Checkout" "Order checkout flow" {
      customer -> web "Clicks checkout"
      web -> api "POST /orders"
      {
        api -> db "Saves order"
      }
      api -> mailer "Sends confirmation email"
      api -> web "Returns 201 Created"
      autolayout lr
    }
  }
}`

test.describe('Flow Playback & Parallel Steps', () => {
  test('steps through dynamic view frames including parallel steps, keyboard controls, and exits cleanly', async ({ workspace }) => {
    const page = workspace.page
    await workspace.parseAndLoad(FLOW_DSL)
    await workspace.setView('Checkout')

    // Tool rail shows Play flow button on dynamic views.
    const playRailBtn = page.getByRole('button', { name: 'Play flow' })
    await expect(playRailBtn).toBeVisible()
    await playRailBtn.click()

    // Playback bar appears and BottomHighlighterBar yields the bottom slot.
    const bar = page.getByRole('region', { name: 'Flow playback' })
    await expect(bar).toBeVisible()
    await expect(page.locator('[data-canvas-chrome="highlighter-bar"]')).toHaveCount(0)

    // Frame 1: Customer -> Storefront active, others inactive.
    await expect(bar.getByTestId('flow-playback-step-badge')).toHaveText('Step 1')
    await expect(bar.getByTestId('flow-playback-counter')).toContainText('of 4')
    await expect(bar).toContainText('Customer → Storefront')
    await expect(page.locator('.react-flow__node[data-id="customer"] .c4-node')).toHaveAttribute('data-playback-state', 'active')
    await expect(page.locator('.react-flow__node[data-id="web"] .c4-node')).toHaveAttribute('data-playback-state', 'active')
    await expect(page.locator('.react-flow__node[data-id="db"] .c4-node')).toHaveAttribute('data-playback-state', 'inactive')

    // Advance via Next button to Step 2.
    await bar.getByRole('button', { name: 'Next flow step' }).click()
    await expect(bar.getByTestId('flow-playback-step-badge')).toHaveText('Step 2')
    await expect(page.locator('.react-flow__node[data-id="customer"] .c4-node')).toHaveAttribute('data-playback-state', 'visited')
    await expect(page.locator('.react-flow__node[data-id="api"] .c4-node')).toHaveAttribute('data-playback-state', 'active')

    // Advance via ArrowRight keyboard shortcut to Step 3 (Parallel).
    await page.keyboard.press('ArrowRight')
    await expect(bar.getByTestId('flow-playback-step-badge')).toHaveText('Step 3')
    await expect(bar.getByTestId('flow-playback-parallel-badge')).toHaveText('2 at once')
    // Parallel branches carry matching lane letters on the canvas.
    await expect(page.locator('.react-flow [data-step-chip="3"]')).toHaveText(['3a', '3b'])
    await expect(bar).toContainText('Saves order')
    await expect(bar).toContainText('Sends confirmation email')
    await expect(page.locator('.react-flow__edge.c4-playback-edge-active')).toHaveCount(2)
    await expect(page.locator('.react-flow__node[data-id="db"] .c4-node')).toHaveAttribute('data-playback-state', 'active')
    await expect(page.locator('.react-flow__node[data-id="mailer"] .c4-node')).toHaveAttribute('data-playback-state', 'active')

    // Step back via ArrowLeft.
    await page.keyboard.press('ArrowLeft')
    await expect(bar.getByTestId('flow-playback-step-badge')).toHaveText('Step 2')

    // The step track jumps straight to any step.
    await bar.getByRole('button', { name: 'Go to step 4' }).click()
    await expect(bar.getByTestId('flow-playback-step-badge')).toHaveText('Step 4')
    await bar.getByRole('button', { name: 'Go to step 2' }).click()
    await expect(bar.getByTestId('flow-playback-step-badge')).toHaveText('Step 2')

    // Exit playback via Escape -> bar disappears, highlighter returns, dimming clears.
    await page.keyboard.press('Escape')
    await expect(bar).toHaveCount(0)
    await expect(page.locator('[data-canvas-chrome="highlighter-bar"]')).toBeVisible()
    await expect(page.locator('.c4-node[data-playback-state]')).toHaveCount(0)

    // Done exits too.
    await playRailBtn.click()
    await expect(bar).toBeVisible()
    await bar.getByRole('button', { name: 'Exit flow playback' }).click()
    await expect(bar).toHaveCount(0)
  })

  test('authors and toggles parallel steps in DynamicStepsEditor', async ({ workspace }) => {
    const page = workspace.page
    await workspace.parseAndLoad(FLOW_DSL)
    await workspace.setView('Checkout')

    await page.getByRole('button', { name: 'Add element' }).click()
    const panel = page.locator('[data-flyout="add-element"]')
    await expect(panel.getByText('Interaction steps')).toBeVisible()

    // Initial parallel pair: rows 2 and 3 both have Step 3 badge and parallel marker.
    const rows = panel.locator('[data-step-row]')
    await expect(rows).toHaveCount(5)
    await expect(rows.nth(2)).toHaveAttribute('data-parallel-step', 'true')
    await expect(rows.nth(3)).toHaveAttribute('data-parallel-step', 'true')

    // Ungroup row 3 -> makes it sequential (steps become 1, 2, 3, 4, 5).
    await panel.getByRole('button', { name: 'Make step 4 sequential' }).click()
    await expect(rows.nth(3)).not.toHaveAttribute('data-parallel-step', 'true')
    await expect(rows.nth(4).getByLabel('Step 5', { exact: true })).toBeVisible()

    // Group it back in parallel -> steps return to 1, 2, 3, 3, 4.
    await panel.getByRole('button', { name: 'Run step 4 in parallel with previous' }).click()
    await expect(rows.nth(2)).toHaveAttribute('data-parallel-step', 'true')
    await expect(rows.nth(3)).toHaveAttribute('data-parallel-step', 'true')
    await expect(rows.nth(4).getByLabel('Step 4', { exact: true })).toBeVisible()

    // Add a new step directly in parallel with the last step (Step 4).
    await panel.getByLabel('Step source').selectOption({ label: 'Order API' })
    await panel.getByLabel('Step destination').selectOption({ label: 'Orders DB' })
    await panel.getByLabel('Step description').fill('Audits checkout')
    await panel.getByRole('radio', { name: 'With step 4' }).click()
    await panel.getByRole('button', { name: 'Add step' }).click()
    await expect(rows).toHaveCount(6)
    await expect(rows.nth(5).getByLabel('Step 4', { exact: true })).toBeVisible()
    await expect(rows.nth(5)).toHaveAttribute('data-parallel-step', 'true')

    // Start playback directly from the editor header.
    await panel.getByRole('button', { name: 'Play flow' }).click()
    await expect(page.getByRole('region', { name: 'Flow playback' })).toBeVisible()
  })
})
