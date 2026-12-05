import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { test, expect } from '../fixtures/workspace'

// TEA-254: the tag manager edits relationship styles and the less common
// element style props, the canvas draws them, and they survive the DSL.

const DSL = `workspace "Styles" {
  model {
    u = person "User"
    s = softwareSystem "Core System" {
      tags "Core"
    }
    u -> s "Uses" "HTTPS" "Async"
  }
  views {
    systemLandscape "landscape" {
      include *
      autoLayout lr
    }
  }
}`

async function openStyleEditor(page: Page) {
  await page.getByTestId('highlighter-segment-tags').click()
  await page.getByRole('dialog', { name: /Highlight by Tag/ }).getByRole('button', { name: 'Edit tag styles' }).click()
  const dialog = page.getByRole('dialog', { name: 'Manage tags' })
  await expect(dialog).toBeVisible()
  return dialog
}

async function exportDsl(page: Page) {
  await page.getByRole('button', { name: 'Export', exact: true }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download Structurizr DSL' }).click()
  const path = await (await download).path()
  expect(path).not.toBeNull()
  return readFile(path!, 'utf8')
}

async function expectStyledCanvas(page: Page) {
  const edge = page.locator('.react-flow__edge .react-flow__edge-path').first()
  await expect(edge).toHaveCSS('stroke', 'rgb(239, 68, 68)')
  await expect(edge).not.toHaveCSS('stroke-dasharray', 'none')
  const node = page.locator('.react-flow__node[data-id="s"] .c4-node')
  await expect(node).toHaveCSS('border-top-color', 'rgb(34, 197, 94)')
  await expect(node).toHaveCSS('border-top-width', '5px')
}

test('relationship and element styles render on the canvas and survive saving and reopening', async ({ workspace, page }) => {
  // Exercise the download fallback; native file pickers cannot be driven by Playwright.
  await page.addInitScript(() => {
    Reflect.deleteProperty(window, 'showOpenFilePicker')
    Reflect.deleteProperty(window, 'showSaveFilePicker')
  })
  await workspace.parseAndLoad(DSL)
  const edge = page.locator('.react-flow__edge .react-flow__edge-path').first()
  await expect(edge).toHaveCSS('stroke-dasharray', 'none')

  const dialog = await openStyleEditor(page)

  await dialog.getByRole('tab', { name: 'Relationship styles' }).click()
  await dialog.getByRole('textbox', { name: 'Color for relationship tag Async' }).fill('#ef4444')
  await dialog.getByRole('combobox', { name: 'Line for Async' }).selectOption('dashed')

  await dialog.getByRole('tab', { name: 'Element styles' }).click()
  await dialog.getByRole('button', { name: 'More styles for Core' }).click()
  await dialog.getByRole('textbox', { name: 'Stroke for Core' }).fill('#22c55e')
  const width = dialog.getByRole('spinbutton', { name: 'Stroke width for Core' })
  await width.fill('5')
  await width.press('Enter')

  await dialog.getByRole('button', { name: 'Close tag manager' }).click()
  await page.keyboard.press('Escape')
  await expectStyledCanvas(page)

  const saved = await exportDsl(page)
  expect(saved).toContain('relationship "Async" {')
  expect(saved).toContain('dashed true')
  expect(saved).toContain('stroke #22c55e')
  expect(saved).toContain('strokeWidth 5')

  await workspace.parseAndLoad(saved)
  await expectStyledCanvas(page)
})
