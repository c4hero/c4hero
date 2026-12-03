import { describe, expect, it } from 'vitest'
import { JSDOM } from 'jsdom'
import { exportWorkspaceAsHtml } from './htmlExport'
import { parseDSL } from './dsl'

// The offline HTML export plays a static view's animation the way the canvas
// does: one step at a time, hiding what is not shown yet (TEA-412).

const DSL = `
workspace "BuildShop" {
  model {
    cust = person "Customer"
    admin = person "Admin"
    shop = softwareSystem "Shop" {
      web = container "Web App"
      api = container "API"
      db = container "Database"
    }
    cust -> web "Browses"
    admin -> web "Administers"
    web -> api "Calls"
    api -> db "Reads"
  }
  views {
    container shop "Containers" {
      include *
      animation {
        cust web
        api
      }
    }
    systemContext shop "Context" { include * }
  }
}`

function dom(html: string) {
  const jsdom = new JSDOM(html, { runScripts: 'dangerously' })
  return { window: jsdom.window, document: jsdom.window.document }
}

function click(document: Document, element: Element) {
  element.dispatchEvent(new document.defaultView!.MouseEvent('click', { bubbles: true }))
}

describe('exportWorkspaceAsHtml — static view animation build-up', () => {
  it('builds the diagram up step by step and shows it whole again on Done', () => {
    const { document } = dom(exportWorkspaceAsHtml(parseDSL(DSL).workspace))
    const bar = document.getElementById('flow-bar') as HTMLElement
    const stage = document.querySelector('.stage[data-view="Containers"]')!
    const hidden = (selector: string) => stage.querySelector(selector)!.classList.contains('flow-hidden')

    // The view opens whole, with the bar offering its steps: two named, and
    // one more for the elements no step names.
    click(document, document.querySelector('.tab[data-view="Containers"]')!)
    expect(bar.hidden).toBe(false)
    expect(document.getElementById('flow-counter')!.textContent).toBe('3 steps')
    expect(stage.querySelectorAll('.flow-hidden')).toHaveLength(0)
    // It says it is a build-up, not a flow.
    expect((document.getElementById('flow-mode') as HTMLElement).hidden).toBe(false)
    expect(bar.getAttribute('aria-label')).toBe('Build-up playback')
    expect(document.getElementById('flow-play')!.getAttribute('aria-label')).toBe('Play build-up')

    click(document, document.getElementById('flow-next')!)
    expect(document.getElementById('flow-badge')!.textContent).toBe('Step 1')
    expect(document.querySelector('#flow-caption .flow-desc')!.textContent).toBe('Adds Customer, Web App')
    expect(hidden('.node[data-id="cust"]')).toBe(false)
    expect(stage.querySelector('.node[data-id="cust"]')!.classList.contains('build-new')).toBe(true)
    expect(stage.querySelectorAll('.edge.build-new')).toHaveLength(1)
    expect(stage.querySelectorAll('.flow-active, .flow-dim, .flow-visited')).toHaveLength(0)
    expect(hidden('.node[data-id="api"]')).toBe(true)
    expect(hidden('.node[data-id="admin"]')).toBe(true)
    expect(stage.querySelectorAll('.edge:not(.flow-hidden)')).toHaveLength(1)
    expect(hidden('.rect.boundary')).toBe(false)

    click(document, document.getElementById('flow-next')!)
    expect(document.querySelector('#flow-caption .flow-desc')!.textContent).toBe('Adds API')
    expect(hidden('.node[data-id="api"]')).toBe(false)
    expect(stage.querySelector('.node[data-id="cust"]')!.classList.contains('build-new')).toBe(false)
    expect(stage.querySelector('.node[data-id="api"]')!.classList.contains('build-new')).toBe(true)
    expect(hidden('.node[data-id="db"]')).toBe(true)
    expect(stage.querySelectorAll('.edge:not(.flow-hidden)')).toHaveLength(2)
    // Only web -> api is new; cust -> web was drawn at step 1.
    expect([...stage.querySelectorAll('.edge.build-new')].map((e) => e.getAttribute('aria-label'))).toEqual([
      expect.stringContaining('Calls'),
    ])

    click(document, document.getElementById('flow-next')!)
    expect(document.querySelector('#flow-caption .flow-desc')!.textContent).toBe('Adds Database, Admin')
    expect(stage.querySelectorAll('.flow-hidden')).toHaveLength(0)

    click(document, document.querySelector('#flow-track .flow-seg[data-frame="0"]')!)
    expect(hidden('.node[data-id="api"]')).toBe(true)
    click(document, document.getElementById('flow-reset')!)
    expect(stage.querySelectorAll('.flow-hidden')).toHaveLength(0)
    expect(stage.querySelectorAll('.build-new')).toHaveLength(0)
  })

  it('hides a boundary until one of its members shows', () => {
    const ws = parseDSL(DSL).workspace
    ws.views.containerViews[0].animation = [['cust'], ['web'], ['api', 'db', 'admin']]
    const { document } = dom(exportWorkspaceAsHtml(ws))
    const stage = document.querySelector('.stage[data-view="Containers"]')!
    click(document, document.querySelector('.tab[data-view="Containers"]')!)
    click(document, document.getElementById('flow-next')!)
    expect(stage.querySelector('.rect.boundary')!.classList.contains('flow-hidden')).toBe(true)
    click(document, document.getElementById('flow-next')!)
    expect(stage.querySelector('.rect.boundary')!.classList.contains('flow-hidden')).toBe(false)
  })

  it('offers no playback on a view without steps', () => {
    const { document } = dom(exportWorkspaceAsHtml(parseDSL(DSL).workspace))
    click(document, document.querySelector('.tab[data-view="Containers"]')!)
    expect((document.getElementById('flow-bar') as HTMLElement).hidden).toBe(false)
    click(document, document.querySelector('.tab[data-view="Context"]')!)
    expect((document.getElementById('flow-bar') as HTMLElement).hidden).toBe(true)
  })
})
