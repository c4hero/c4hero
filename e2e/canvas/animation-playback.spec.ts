import type { Page } from '@playwright/test'
import { test, expect } from '../fixtures/workspace'

// A static view's Structurizr `animation` plays through the Flow Playback bar
// as a build-up: the diagram grows step by step, and what each step adds is
// ringed (TEA-412).
const ANIMATION_DSL = `workspace "BuildUp" {
  model {
    customer = person "Customer"
    admin = person "Admin"
    shop = softwareSystem "Web Shop" {
      web = container "Storefront"
      api = container "Order API"
      db = container "Orders DB"
      web -> api "Submits order"
      api -> db "Persists order"
    }
    customer -> web "Opens checkout"
    admin -> web "Administers"
  }
  views {
    container shop "Containers" "Containers" {
      include *
      animation {
        customer web
        api db
      }
      autolayout lr
    }
    systemLandscape landscape "Landscape" {
      include *
      autolayout lr
    }
  }
}`

/** The canvas pan/zoom once it has stopped moving. */
async function settledFraming(page: Page): Promise<string> {
  let previous: string | null = null
  await expect.poll(async () => {
    const now = await page.locator('.react-flow__viewport').getAttribute('style')
    const settled = now === previous
    previous = now
    return settled
  }, { intervals: [300] }).toBe(true)
  return previous ?? ''
}

test.describe('Animation build-up playback', () => {
  test('builds a static view up step by step and shows it whole again on exit', async ({ workspace }) => {
    const page = workspace.page
    await workspace.parseAndLoad(ANIMATION_DSL)

    // A view without steps has no Play button.
    await workspace.setView('landscape')
    await expect(page.getByRole('button', { name: 'Build up view' })).toHaveCount(0)

    await workspace.setView('Containers')
    const play = page.getByRole('button', { name: 'Build up view' })
    await expect(play).toBeVisible()
    const framing = await settledFraming(page)
    await play.click()

    const bar = page.getByRole('region', { name: 'Build-up playback' })
    await expect(bar).toBeVisible()
    await expect(page.locator('[data-canvas-chrome="highlighter-bar"]')).toHaveCount(0)
    await expect(bar.getByTestId('flow-playback-mode')).toHaveText('Build-up')

    // Step 1: Customer and Storefront only, with the one relationship between them.
    await expect(bar.getByTestId('flow-playback-step-badge')).toHaveText('Step 1')
    await expect(bar.getByTestId('flow-playback-counter')).toContainText('of 3')
    await expect(bar).toContainText('Adds Customer, Storefront')
    await expect(page.locator('.react-flow__node[data-id="customer"]')).toBeVisible()
    await expect(page.locator('.react-flow__node[data-id="customer"]')).toHaveClass(/c4-buildup-node-new/)
    await expect(page.locator('.react-flow__edge.c4-buildup-edge-new')).toHaveCount(1)
    await expect(page.locator('.react-flow__node[data-id="api"]')).toHaveCount(0)
    await expect(page.locator('.react-flow__node[data-id="admin"]')).toHaveCount(0)
    await expect(page.locator('.react-flow__edge')).toHaveCount(1)

    // Step 2 adds the API and the database, and the relationships they complete.
    await page.keyboard.press('ArrowRight')
    await expect(bar.getByTestId('flow-playback-step-badge')).toHaveText('Step 2')
    await expect(bar).toContainText('Adds Order API, Orders DB')
    await expect(page.locator('.react-flow__node[data-id="api"]')).toBeVisible()
    await expect(page.locator('.react-flow__node[data-id="customer"]')).not.toHaveClass(/c4-buildup-node-new/)
    await expect(page.locator('.react-flow__node[data-id="api"]')).toHaveClass(/c4-buildup-node-new/)
    await expect(page.locator('.react-flow__edge')).toHaveCount(3)
    // Storefront -> Order API and Order API -> Orders DB are new; Customer -> Storefront is not.
    await expect(page.locator('.react-flow__edge.c4-buildup-edge-new')).toHaveCount(2)
    // Nothing is dimmed the way a flow dims what it has not reached.
    await expect(page.locator('.react-flow__node[class*="c4-playback-node-"]')).toHaveCount(0)

    // Step 3 adds what no step names.
    await bar.getByRole('button', { name: 'Next build-up step' }).click()
    await expect(bar).toContainText('Adds Admin')
    await expect(page.locator('.react-flow__node[data-id="admin"]')).toBeVisible()
    await expect(page.locator('.react-flow__edge')).toHaveCount(4)

    // Back to step 1, then Esc shows the full diagram again.
    await bar.getByRole('button', { name: 'Go to step 1' }).click()
    await expect(page.locator('.react-flow__node[data-id="db"]')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(bar).toHaveCount(0)
    await expect(page.locator('.react-flow__node[data-id="db"]')).toBeVisible()
    await expect(page.locator('.react-flow__edge')).toHaveCount(4)
    // ...framed as it was before playback.
    expect(await settledFraming(page)).toBe(framing)

    // Done exits too.
    await play.click()
    await expect(page.locator('.react-flow__node[data-id="admin"]')).toHaveCount(0)
    await bar.getByRole('button', { name: 'Exit build-up playback' }).click()
    await expect(bar).toHaveCount(0)
    await expect(page.locator('.react-flow__node[data-id="admin"]')).toBeVisible()
  })
})
