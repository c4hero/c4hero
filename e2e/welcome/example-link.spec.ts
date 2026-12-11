import { test, expect } from '../fixtures/workspace'
import type { Page } from '@playwright/test'

// "Try it" links from the landing site (TEA-421).

type StoreSnapshot = { name: string | null; view: string | null; mode: string; filename: string | null; people: string[] }

async function store(page: Page): Promise<StoreSnapshot> {
  return page.evaluate(() => {
    const s = (window as unknown as { __testStore: () => {
      workspace: { name: string; model: { people: { name: string }[] } } | null
      activeViewKey: string | null
      rendererMode: string
      activeWorkspaceFilename: string | null
    } }).__testStore()
    return {
      name: s.workspace?.name ?? null,
      view: s.activeViewKey,
      mode: s.rendererMode,
      filename: s.activeWorkspaceFilename,
      people: s.workspace?.model.people.map((p) => p.name) ?? [],
    }
  })
}

/** Dismiss the canvas guide without clearing storage on later loads, so a
 *  reload keeps the crash-recovery copy. */
async function prepare(page: Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem('c4hero.json', JSON.stringify({ canvasGuideDismissed: true }))
  })
}

async function waitForCrashRecovery(page: Page, name: string) {
  await expect.poll(() => page.evaluate(() => {
    const raw = window.localStorage.getItem('c4hero_crash_recovery')
    return raw ? (JSON.parse(raw) as { name: string; model: { people: { name: string }[] } }) : null
  }).then((ws) => ws ? `${ws.name}|${ws.model.people.map((p) => p.name).join(',')}` : null), { timeout: 10000 }).toContain(name)
}

test.describe('Open a built-in example from a link (TEA-421)', () => {
  test('opens the example unsaved, clears the query in place, and Back skips the link', async ({ page }) => {
    await prepare(page)
    await page.goto('/')
    await expect(page.getByRole('heading', { name: /Diagram your architecture/ })).toBeVisible()

    await page.goto('/?example=microservices')
    await expect(page.locator('.react-flow__node').first()).toBeVisible({ timeout: 10000 })
    expect(await store(page)).toMatchObject({ name: 'Microservices Architecture', view: 'SystemLandscape', mode: 'diagram', filename: null })
    await expect(page).toHaveURL(/\/collection\/[^?]+$/)
    expect(new URL(page.url()).search).toBe('')

    // The link's entry was replaced, so no step back returns to the
    // parameterised URL: Back walks the canvas entries, then the start screen
    // that came before the link.
    for (let i = 0; i < 3 && new URL(page.url()).pathname !== '/'; i++) {
      await page.goBack()
      expect(new URL(page.url()).search).toBe('')
    }
    await expect(page.getByRole('heading', { name: /Diagram your architecture/ })).toBeVisible()
    expect(new URL(page.url()).search).toBe('')
  })

  test('opens on the named view', async ({ page }) => {
    await prepare(page)
    await page.goto('/?example=big-bank&view=Containers')
    await expect(page.locator('.react-flow__node').first()).toBeVisible({ timeout: 10000 })
    expect(await store(page)).toMatchObject({ name: 'Big Bank plc', view: 'Containers', mode: 'diagram' })
    expect(new URL(page.url()).search).toBe('')
  })

  test('opens an unknown view on the default view', async ({ page }) => {
    await prepare(page)
    await page.goto('/?example=monolith&view=Nowhere')
    await expect(page.locator('.react-flow__node').first()).toBeVisible({ timeout: 10000 })
    expect(await store(page)).toMatchObject({ name: 'Monolithic Application', view: 'SystemLandscape' })
  })

  test('turns Zoom on with zoom=1', async ({ page }) => {
    await prepare(page)
    await page.goto('/?example=event-driven&view=Containers&zoom=1')
    await expect(page.locator('.react-flow__node').first()).toBeVisible({ timeout: 10000 })
    expect(await store(page)).toMatchObject({ name: 'Event-Driven Architecture', view: 'Containers', mode: 'zoom' })
    // Nothing drew the diagram first, so the link frames the model itself.
    const viewport = page.viewportSize()!
    await expect.poll(async () => {
      const boxes = await page.locator('.react-flow__node').evaluateAll((nodes) => nodes.map((n) => n.getBoundingClientRect().toJSON()))
      return boxes.length > 0 && boxes.every((b) => b.left >= 0 && b.top >= 0 && b.right <= viewport.width && b.bottom <= viewport.height)
    }, { timeout: 5000 }).toBe(true)
  })

  test('ignores zoom=1 on a view where Zoom does not apply', async ({ page }) => {
    await prepare(page)
    await page.goto('/?example=microservices&view=PlaceOrder&zoom=1')
    await expect(page.locator('.react-flow__node').first()).toBeVisible({ timeout: 10000 })
    expect(await store(page)).toMatchObject({ view: 'PlaceOrder', mode: 'diagram' })
  })

  test('falls back to the first run for an unknown name, without an error', async ({ page }) => {
    await prepare(page)
    await page.goto('/?example=nope&view=Containers')
    await expect(page.getByRole('heading', { name: /Diagram your architecture/ })).toBeVisible()
    await expect(page).toHaveURL(/\/$/)
    await expect(page.getByRole('alert')).toHaveCount(0)
    expect((await store(page)).name).toBeNull()
  })

  test('a reload keeps the visitor\'s edits instead of reopening the example', async ({ page }) => {
    await prepare(page)
    await page.goto('/?example=microservices')
    await expect(page.locator('.react-flow__node').first()).toBeVisible({ timeout: 10000 })
    await page.evaluate(() => {
      const s = (window as unknown as { __testStore: () => {
        workspace: { model: { people: { id: string }[] } }
        updateElement: (id: string, changes: { name: string }) => void
      } }).__testStore()
      s.updateElement(s.workspace.model.people[0].id, { name: 'Renamed by me' })
    })
    await waitForCrashRecovery(page, 'Renamed by me')

    await page.reload()
    await expect(page.locator('.react-flow__node, h1').first()).toBeVisible({ timeout: 10000 })
    expect(new URL(page.url()).search).toBe('')
    // Whatever the reload restores, it is never a fresh copy of the example.
    const after = await store(page)
    if (after.name) expect(after.people).toContain('Renamed by me')
    await waitForCrashRecovery(page, 'Renamed by me')
  })

  test('opens straight over an untouched example kept from an earlier link', async ({ page }) => {
    await prepare(page)
    await page.goto('/?example=microservices')
    await expect(page.locator('.react-flow__node').first()).toBeVisible({ timeout: 10000 })
    await waitForCrashRecovery(page, 'Microservices Architecture')

    await page.goto('/?example=big-bank')
    await expect(page.locator('.react-flow__node').first()).toBeVisible({ timeout: 10000 })
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect((await store(page)).name).toBe('Big Bank plc')
  })

  test('asks before opening over a kept diagram that may hold unsaved work', async ({ page }) => {
    await prepare(page)
    await page.goto('/')
    await page.evaluate(async () => {
      const { createBlankWorkspace } = await import('/src/lib/templates.ts')
      const { saveToLocalStorage } = await import('/src/lib/fileIO.ts')
      const mine = createBlankWorkspace()
      mine.name = 'Payments'
      mine.model.people.push({ id: 'me', type: 'person', name: 'My own work', tags: [], properties: {} })
      saveToLocalStorage(mine)
    })

    await page.goto('/?example=big-bank')
    const dialog = page.getByRole('dialog', { name: 'Open the Big Bank example?' })
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('“Payments”')

    // Not now keeps the kept copy and clears the query.
    await dialog.getByRole('button', { name: 'Not now' }).click()
    await expect(dialog).toBeHidden()
    await expect(page).toHaveURL(/\/$/)
    await waitForCrashRecovery(page, 'My own work')

    // Asked again, Open example opens it.
    await page.goto('/?example=big-bank&view=Containers')
    await page.getByRole('dialog').getByRole('button', { name: 'Open example' }).click()
    await expect(page.locator('.react-flow__node').first()).toBeVisible({ timeout: 10000 })
    expect(await store(page)).toMatchObject({ name: 'Big Bank plc', view: 'Containers' })
    expect(new URL(page.url()).search).toBe('')
  })
})
