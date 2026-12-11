import { test, expect } from '../fixtures/workspace'
import type { Page } from '@playwright/test'
import type { WorkspaceState } from '../../src/store/workspace-types'

/** Moving things on the canvas is an edit like any other: one drag, one undo
 *  step, whatever was dragged (a card, a multi-selection, a group, or the
 *  scope boundary). Ctrl/Cmd+Z puts everything back where it was. */
const DSL = `workspace "Moves" {
  model {
    shop = softwareSystem "Web Shop" {
      group "Front end" {
        spa = container "Storefront" "" "React"
        bff = container "BFF" "" "Node.js"
      }
      api = container "Shop API" "" "Kotlin"
      db = container "Shop DB" "" "PostgreSQL"
      spa -> bff "Calls"
      bff -> api "Calls"
      api -> db "Reads"
    }
  }
  views {
    container shop "Containers" {
      include *
      autolayout lr
    }
  }
}`

type Positions = Record<string, { x?: number; y?: number }>

async function positions(page: Page): Promise<Positions> {
  return page.evaluate(() => {
    const s = (window as unknown as { __testStore(): WorkspaceState }).__testStore()
    const view = s.workspace!.views.containerViews[0]
    return Object.fromEntries(view.elements.map((e) => [e.id, { x: e.x, y: e.y }]))
  })
}

async function undoDepth(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __testStore(): WorkspaceState }).__testStore().undoStack.length)
}

/** Drag from the centre of `locator`'s box (or a point inside it) by dx, dy. */
async function drag(page: Page, from: { x: number; y: number }, dx: number, dy: number) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 10 })
  await page.mouse.up()
  await page.waitForTimeout(150)
}

async function centre(page: Page, selector: string) {
  const box = (await page.locator(selector).first().boundingBox())!
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

async function undo(page: Page) {
  await page.keyboard.press('ControlOrMeta+z')
  await page.waitForTimeout(150)
}

test.describe('Undoing moves on the canvas', () => {
  test.beforeEach(async ({ workspace, page }) => {
    await workspace.parseAndLoad(DSL)
    // Let the initial fit and layout settle, so a measured point is where the
    // card still is when the pointer arrives.
    const node = page.locator('.react-flow__node[data-id="api"]')
    let last = ''
    await expect.poll(async () => {
      const box = JSON.stringify(await node.boundingBox())
      const stable = box === last
      last = box
      return stable
    }, { intervals: [250] }).toBe(true)
  })

  test('a single card move is one undo step', async ({ page }) => {
    const before = await positions(page)
    const depth = await undoDepth(page)
    await drag(page, await centre(page, '.react-flow__node[data-id="api"] .c4-node'), 80, 60)
    const after = await positions(page)
    expect(after.api.x).not.toBe(before.api.x)
    expect(await undoDepth(page)).toBe(depth + 1)

    await undo(page)
    expect((await positions(page)).api).toEqual(before.api)
    // The card on screen goes back too, not just the stored position.
    const node = page.locator('.react-flow__node[data-id="api"]')
    await expect.poll(async () => (await node.evaluate((el) => (el as HTMLElement).style.transform))).toContain(`${before.api.x}px`)
  })

  test('a group move is one undo step that restores every member', async ({ page }) => {
    const before = await positions(page)
    const depth = await undoDepth(page)
    // Grab the group by its label strip, away from the member cards.
    const group = (await page.locator('.react-flow__node[data-id^="group-"]').first().boundingBox())!
    await drag(page, { x: group.x + 30, y: group.y + 12 }, 90, 70)
    const after = await positions(page)
    expect(after.spa.x).not.toBe(before.spa.x)
    expect(after.bff.x).not.toBe(before.bff.x)
    expect(await undoDepth(page)).toBe(depth + 1)

    await undo(page)
    const restored = await positions(page)
    expect(restored.spa).toEqual(before.spa)
    expect(restored.bff).toEqual(before.bff)
  })

  test('dragging a multi-selection saves every card and undoes as one step', async ({ page }) => {
    const before = await positions(page)
    await page.locator('.react-flow__node[data-id="api"] .c4-node').click()
    await page.locator('.react-flow__node[data-id="bff"] .c4-node').click({ modifiers: ['ControlOrMeta'] })
    // Selection reaches the store a beat after the click.
    await expect.poll(() => page.evaluate(() =>
      [...(window as unknown as { __testStore(): WorkspaceState }).__testStore().selectedElementIds].sort())).toEqual(['api', 'bff'])
    const depth = await undoDepth(page)
    await drag(page, await centre(page, '.react-flow__node[data-id="api"] .c4-node'), 70, 50)
    const after = await positions(page)
    expect(after.api.x).not.toBe(before.api.x)
    expect(after.bff.x).not.toBe(before.bff.x)
    expect(await undoDepth(page)).toBe(depth + 1)

    await undo(page)
    const restored = await positions(page)
    expect(restored.api).toEqual(before.api)
    expect(restored.bff).toEqual(before.bff)
  })

  test('a scope boundary move is one undo step that restores every member', async ({ page }) => {
    const before = await positions(page)
    const depth = await undoDepth(page)
    // The boundary moves by its label; its body is click-through.
    const label = (await page.locator('.react-flow__node[data-id="__scope_boundary__shop"] .c4-overlay-drag-handle').boundingBox())!
    await drag(page, { x: label.x + 12, y: label.y + label.height / 2 }, 80, 50)
    const after = await positions(page)
    for (const id of ['spa', 'bff', 'api', 'db']) expect(after[id].x).not.toBe(before[id].x)
    expect(await undoDepth(page)).toBe(depth + 1)

    await undo(page)
    expect(await positions(page)).toEqual(before)
  })

  test('an align is one undo step', async ({ page }) => {
    // Give the two cards different heights on the canvas first.
    await drag(page, await centre(page, '.react-flow__node[data-id="api"] .c4-node'), 0, 90)
    const before = await positions(page)
    expect(before.api.y).not.toBe(before.db.y)
    await page.locator('.react-flow__node[data-id="api"] .c4-node').click()
    await page.locator('.react-flow__node[data-id="db"] .c4-node').click({ modifiers: ['ControlOrMeta'] })
    await expect.poll(() => page.evaluate(() =>
      [...(window as unknown as { __testStore(): WorkspaceState }).__testStore().selectedElementIds].sort())).toEqual(['api', 'db'])
    const depth = await undoDepth(page)

    await page.locator('button[title="Align elements"]').click()
    await page.getByRole('button', { name: 'Align top' }).click()
    await expect.poll(async () => { const p = await positions(page); return p.api.y === p.db.y }).toBe(true)
    expect(await undoDepth(page)).toBe(depth + 1)

    await undo(page)
    expect(await positions(page)).toEqual(before)
  })

  test('a click without movement adds no undo step', async ({ page }) => {
    const depth = await undoDepth(page)
    await page.locator('.react-flow__node[data-id="api"] .c4-node').click()
    await page.waitForTimeout(150)
    expect(await undoDepth(page)).toBe(depth)
  })
})
