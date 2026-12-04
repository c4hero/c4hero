import { describe, expect, it } from 'vitest'
import { JSDOM } from 'jsdom'
import { exportWorkspaceAsHtml, htmlExportFilename, wrapText } from './htmlExport'
import { createBigBankSample } from './templates'
import { TECH_ICON_CATALOG } from './techIcons/catalog'
import { parseDSL } from './dsl'
import type { Workspace } from '@/types/model'

const SHOP_DSL = `
workspace "Shop" "An online store" {
  model {
    cust = person "Customer" "Buys things"
    shop = softwareSystem "Shop" "The store" {
      web = container "Web App" "Storefront UI" "React"
      db = container "Database" "Orders and users" "Postgres"
      web -> db "Reads from" "SQL"
    }
    cust -> web "Browses"
  }
  views {
    systemContext shop "Context" { include * }
    container shop "Containers" { include * }
  }
}`

function shop(): Workspace {
  return parseDSL(SHOP_DSL).workspace
}

function dom(html: string): { window: Window & typeof globalThis; document: Document } {
  const jsdom = new JSDOM(html, { runScripts: 'dangerously' })
  return {
    window: jsdom.window as unknown as Window & typeof globalThis,
    document: jsdom.window.document,
  }
}

function click(document: Document, element: Element) {
  const MouseEvent = document.defaultView!.MouseEvent
  element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
}

describe('wrapText', () => {
  it('returns nothing for blank text', () => {
    expect(wrapText('   ', 10, 2)).toEqual([])
  })

  it('wraps on word boundaries', () => {
    expect(wrapText('the quick brown fox jumps', 11, 5)).toEqual(['the quick', 'brown fox', 'jumps'])
  })

  it('hard-breaks a word longer than the line', () => {
    expect(wrapText('supercalifragilistic', 8, 5)).toEqual(['supercal', 'ifragili', 'stic'])
  })

  it('ellipsizes past the line budget instead of growing the node', () => {
    const lines = wrapText('one two three four five six seven eight nine ten', 9, 2)
    expect(lines).toHaveLength(2)
    expect(lines[1].endsWith('...')).toBe(true)
  })

  it('collapses runs of whitespace', () => {
    expect(wrapText('a\n\n  b', 20, 2)).toEqual(['a b'])
  })
})

describe('exportWorkspaceAsHtml — document shape', () => {
  it('emits a complete standalone document', () => {
    const html = exportWorkspaceAsHtml(shop())
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true)
    expect(html).toContain('<title>Shop</title>')
    expect(html.trimEnd().endsWith('</html>')).toBe(true)
  })

  it('locks itself down with a no-network CSP', () => {
    const html = exportWorkspaceAsHtml(shop())
    expect(html).toContain(`http-equiv="Content-Security-Policy"`)
    expect(html).toContain(`default-src 'none'`)
  })

  it('never references anything outside the file', () => {
    const html = exportWorkspaceAsHtml(shop())
    expect(html).not.toMatch(/<script[^>]+\ssrc=/i)
    expect(html).not.toMatch(/<link\b/i)
    expect(html).not.toMatch(/<img\b/i)
    expect(html).not.toContain('@import')
    // No CSS asset references either — url() would fetch.
    expect(html).not.toMatch(/url\((?!#)/)
  })

  it('renders one stage and one tab per drawable view', () => {
    const html = exportWorkspaceAsHtml(shop())
    expect(html.match(/class="stage"/g)).toHaveLength(2)
    expect(html).toContain('data-view="Context"')
    expect(html).toContain('data-view="Containers"')
  })

  it('shows the first view even with scripts blocked', () => {
    const html = exportWorkspaceAsHtml(shop())
    const stages = html.match(/<div class="stage" data-view="[^"]+"( hidden)?>/g)!
    expect(stages[0]).not.toContain('hidden')
    expect(stages[1]).toContain('hidden')
  })

  it('draws the relationships Structurizr implies in an include * view (#230)', () => {
    // `cust -> web` is declared at container level; the context view shows
    // the Shop system, so it draws the implied Customer -> Shop, as the
    // canvas does.
    const { document } = dom(exportWorkspaceAsHtml(shop()))
    const labels = [...document.querySelectorAll('.stage[data-view="Context"] .e-label')].map((label) => label.textContent)
    expect(labels).toEqual(['Browses'])
  })

  it('is deterministic', () => {
    expect(exportWorkspaceAsHtml(shop())).toBe(exportWorkspaceAsHtml(shop()))
  })

  it('skips view types the canvas cannot draw yet', () => {
    const ws = shop()
    ws.views.deploymentViews.push({
      type: 'deployment', key: 'Live', title: 'Live', environment: 'Live', elements: [], relationships: [],
    })
    expect(exportWorkspaceAsHtml(ws).match(/class="stage"/g)).toHaveLength(2)
  })

  it('handles a workspace with no views at all', () => {
    const ws = shop()
    ws.views.systemContextViews = []
    ws.views.containerViews = []
    ws.views.systemLandscapeViews = []
    ws.views.componentViews = []
    const html = exportWorkspaceAsHtml(ws)
    expect(html).toContain('no views to render')
  })

  it('does not blow a tiny diagram up to fill the screen', () => {
    const ws = shop()
    ws.views.containerViews = []
    ws.views.systemContextViews[0].elements = [{ id: 'cust' }]
    ws.views.systemContextViews[0].relationships = []
    const viewBox = exportWorkspaceAsHtml(ws).match(/viewBox="0 0 (\d+(?:\.\d+)?) (\d+(?:\.\d+)?)"/)!
    expect(Number(viewBox[1])).toBeGreaterThanOrEqual(1100)
    expect(Number(viewBox[2])).toBeGreaterThanOrEqual(680)
  })

  it('lets a large diagram set its own viewBox', () => {
    const big = exportWorkspaceAsHtml(createBigBankSample())
    const widths = Array.from(big.matchAll(/viewBox="0 0 (\d+(?:\.\d+)?) /g)).map((m) => Number(m[1]))
    expect(Math.max(...widths)).toBeGreaterThan(1100)
  })

  it('names the file after the workspace', () => {
    expect(htmlExportFilename(shop())).toBe('Shop.html')
    expect(htmlExportFilename({ ...shop(), name: '  ' })).toBe('workspace.html')
  })
})

describe('exportWorkspaceAsHtml — untrusted content', () => {
  it('escapes markup in element names instead of emitting it', () => {
    const ws = shop()
    ws.model.people[0].name = '<script>alert(1)</script>'
    const html = exportWorkspaceAsHtml(ws)
    expect(html).not.toContain('<script>alert(1)</script>')
    expect(html).toContain('&lt;script&gt;')
    // The JSON island must not be closable from inside a string either.
    expect(html).toContain('\\u003c/script')
  })

  it('escapes quotes so attributes cannot be broken out of', () => {
    const ws = shop()
    ws.model.softwareSystems[0].containers[0].name = 'a" onload="x'
    const html = exportWorkspaceAsHtml(ws)
    expect(html).not.toContain('onload="x')
  })

  it('does not let a non-numeric stroke width reach the SVG', () => {
    const ws = shop()
    // Only reachable from hand-edited localStorage or an imported JSON — the
    // DSL parser rejects non-numbers — but the exporter should still be total.
    ws.views.configuration.styles.elements.push(
      { tag: 'Person', strokeWidth: '2" onload="x' as unknown as number },
    )
    const html = exportWorkspaceAsHtml(ws)
    expect(html).not.toContain('onload="x')
    expect(html).toContain('stroke-width="1.5"')
  })

  it('drops element URLs that are not http(s)', () => {
    const ws = shop()
    ws.model.people[0].url = 'javascript:alert(1)'
    ws.model.softwareSystems[0].url = 'https://runbook.example/shop'
    const html = exportWorkspaceAsHtml(ws)
    expect(html).not.toContain('javascript:')
    expect(html).toContain('https://runbook.example/shop')
  })
})

describe('exportWorkspaceAsHtml — the Big Bank sample', () => {
  const html = exportWorkspaceAsHtml(createBigBankSample(), { generator: 'c4hero test' })

  it('stays far under the 1.5 MB budget', () => {
    expect(new TextEncoder().encode(html).length).toBeLessThan(1_500_000)
  })

  it('renders every drawable view of the sample', () => {
    const sample = createBigBankSample()
    const expected =
      sample.views.systemLandscapeViews.length +
      sample.views.systemContextViews.length +
      sample.views.containerViews.length +
      sample.views.componentViews.length +
      sample.views.dynamicViews.length
    expect(sample.views.dynamicViews.length).toBeGreaterThan(0)
    expect(html.match(/class="stage"/g)).toHaveLength(expected)
  })

  it('draws a boundary around the containers of a container view', () => {
    expect(html).toContain('class="rect boundary"')
  })

  it('credits the generator', () => {
    expect(html).toContain('c4hero test')
  })
})

describe('the exported viewer, running', () => {
  it('shows the first view and hides the rest', () => {
    const { document } = dom(exportWorkspaceAsHtml(shop()))
    const stages = document.querySelectorAll<HTMLElement>('.stage')
    expect(stages[0].hidden).toBe(false)
    expect(stages[1].hidden).toBe(true)
    expect(document.querySelector('.tab[aria-current]')!.getAttribute('data-view')).toBe('Context')
  })

  it('switches views from the tab bar', () => {
    const { document } = dom(exportWorkspaceAsHtml(shop()))
    click(document, document.querySelector('.tab[data-view="Containers"]')!)

    const stages = document.querySelectorAll<HTMLElement>('.stage')
    expect(stages[0].hidden).toBe(true)
    expect(stages[1].hidden).toBe(false)
  })

  it('opens element details on click', () => {
    const { document } = dom(exportWorkspaceAsHtml(shop()))
    const node = document.querySelector('.stage:not([hidden]) .node[data-id="cust"]')!
    click(document, node.querySelector('rect')!)

    const details = document.getElementById('details') as HTMLElement
    expect(details.hidden).toBe(false)
    expect(details.textContent).toContain('Customer')
    expect(details.textContent).toContain('Buys things')
    expect(node.classList.contains('selected')).toBe(true)
  })

  it('shows technology and tags for a container', () => {
    const { document } = dom(exportWorkspaceAsHtml(shop()))
    click(document, document.querySelector('.tab[data-view="Containers"]')!)
    click(document, document.querySelector('.stage:not([hidden]) .node[data-id="web"]')!)

    const details = document.getElementById('details') as HTMLElement
    expect(details.textContent).toContain('React')
    expect(details.textContent).toContain('Technology')
  })

  it('clears the details panel when the background is clicked', () => {
    const { document } = dom(exportWorkspaceAsHtml(shop()))
    click(document, document.querySelector('.stage:not([hidden]) .node')!)
    expect((document.getElementById('details') as HTMLElement).hidden).toBe(false)

    click(document, document.querySelector('.stage:not([hidden]) svg')!)
    expect((document.getElementById('details') as HTMLElement).hidden).toBe(true)
  })

  it('drills into a child view and comes back', () => {
    const { document } = dom(exportWorkspaceAsHtml(shop()))
    click(document, document.querySelector('.stage:not([hidden]) .node[data-id="shop"]')!)

    const drill = Array.from(document.querySelectorAll('#details button'))
      .find((button) => button.textContent === 'Zoom in')!
    expect(drill).toBeTruthy()
    click(document, drill)

    expect(document.querySelector('.stage:not([hidden])')!.getAttribute('data-view')).toBe('Containers')
    const back = document.getElementById('back') as HTMLElement
    expect(back.hidden).toBe(false)

    click(document, back)
    expect(document.querySelector('.stage:not([hidden])')!.getAttribute('data-view')).toBe('Context')
  })

  it('drills through on double-click', () => {
    const { document } = dom(exportWorkspaceAsHtml(shop()))
    const node = document.querySelector('.stage:not([hidden]) .node[data-id="shop"]')!
    node.dispatchEvent(new (document.defaultView!.MouseEvent)('dblclick', { bubbles: true }))
    expect(document.querySelector('.stage:not([hidden])')!.getAttribute('data-view')).toBe('Containers')
  })

  it('dims everything the search box does not match', () => {
    const { window, document } = dom(exportWorkspaceAsHtml(shop()))
    click(document, document.querySelector('.tab[data-view="Containers"]')!)

    const search = document.getElementById('q') as HTMLInputElement
    search.value = 'postgres'
    search.dispatchEvent(new window.Event('input', { bubbles: true }))

    const stage = document.querySelector('.stage:not([hidden])')!
    expect(stage.querySelector('.node[data-id="db"]')!.classList.contains('hit')).toBe(true)
    expect(stage.querySelector('.node[data-id="web"]')!.classList.contains('dim')).toBe(true)
  })

  it('renders a perspective lens picker, filters nodes, and shows perspectives in details', () => {
    const ws = shop()
    ws.model.softwareSystems[0].containers[0].perspectives = [
      { name: 'Security', description: 'CSP + OAuth2', value: 'High' },
    ]
    const html = exportWorkspaceAsHtml(ws)
    expect(html).toContain('id="lens"')
    const { window, document } = dom(html)
    click(document, document.querySelector('.tab[data-view="Containers"]')!)

    const lens = document.getElementById('lens') as HTMLSelectElement
    lens.value = 'Security'
    lens.dispatchEvent(new window.Event('change', { bubbles: true }))

    const stage = document.querySelector('.stage:not([hidden])')!
    expect(stage.querySelector('.node[data-id="web"]')!.classList.contains('hit')).toBe(true)
    expect(stage.querySelector('.node[data-id="db"]')!.classList.contains('dim')).toBe(true)

    click(document, stage.querySelector('.node[data-id="web"]')!)
    const details = document.getElementById('details') as HTMLElement
    expect(details.textContent).toContain('Perspectives')
    expect(details.textContent).toContain('Security')
    expect(details.textContent).toContain('CSP + OAuth2')
    expect(details.textContent).toContain('High')
  })

  it('clears the search, then the selection, on Escape', () => {
    const { window, document } = dom(exportWorkspaceAsHtml(shop()))
    const search = document.getElementById('q') as HTMLInputElement
    search.value = 'customer'
    search.dispatchEvent(new window.Event('input', { bubbles: true }))
    click(document, document.querySelector('.stage:not([hidden]) .node')!)

    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(search.value).toBe('')

    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect((document.getElementById('details') as HTMLElement).hidden).toBe(true)
  })

  it('renders a link only for a safe element URL', () => {
    const ws = shop()
    ws.model.people[0].url = 'https://wiki.example/customer'
    const { document } = dom(exportWorkspaceAsHtml(ws))
    click(document, document.querySelector('.stage:not([hidden]) .node[data-id="cust"]')!)

    const link = document.querySelector('#details a') as HTMLAnchorElement
    expect(link.href).toBe('https://wiki.example/customer')
    expect(link.rel).toBe('noreferrer noopener')
  })

  it('pans the viewport without touching the saved geometry', () => {
    const { document } = dom(exportWorkspaceAsHtml(shop()))
    const viewport = document.querySelector('.stage:not([hidden]) .viewport')!
    expect(viewport.getAttribute('transform')).toBe('translate(0,0) scale(1)')

    click(document, document.getElementById('fit')!)
    expect(viewport.getAttribute('transform')).toBe('translate(0,0) scale(1)')
  })

  it('survives a workspace whose only view is empty', () => {
    const ws = shop()
    ws.views.containerViews = []
    ws.views.systemContextViews[0].elements = []
    ws.views.systemContextViews[0].relationships = []
    const { document } = dom(exportWorkspaceAsHtml(ws))
    expect(document.querySelectorAll('.node')).toHaveLength(0)
    expect(document.querySelector('.stage:not([hidden])')).toBeTruthy()
  })
})

describe('exportWorkspaceAsHtml — technology logos (TEA-384)', () => {
  // Imported directly: in the app the catalog is a lazy chunk the caller loads.
  const techIcons = TECH_ICON_CATALOG
  const KOTLIN = 'M24 24H0V0h24L12 12Z'

  function logos(html: string): Record<string, string | null> {
    const { document } = dom(html)
    const out: Record<string, string | null> = {}
    for (const node of document.querySelectorAll('.stage[data-view="Containers"] .node')) {
      out[node.getAttribute('data-id')!] = node.querySelector('.n-icon use')?.getAttribute('href') ?? null
    }
    return out
  }

  it('draws nothing without the catalog, as before', () => {
    const html = exportWorkspaceAsHtml(shop())
    expect(html).not.toContain('n-icon')
    expect(html).not.toContain('<symbol')
  })

  it('draws auto-detected logos from shared symbols', () => {
    const html = exportWorkspaceAsHtml(shop(), { techIcons })
    expect(logos(html)).toEqual({ cust: null, web: '#ti-react', db: '#ti-postgresql' })
    // Each used logo is stored once, however many nodes and views draw it.
    expect(html.match(/<symbol id="ti-react"/g)).toHaveLength(1)
    expect(html.match(/<symbol /g)).toHaveLength(2)
    const { document } = dom(html)
    expect(document.querySelector('.n-icon title')!.textContent).toBe('React')
  })

  it('honours a pinned logo and a pinned none', () => {
    const ws = shop()
    const [web, db] = ws.model.softwareSystems[0].containers
    web.properties['c4hero.icon'] = 'kotlin'
    db.properties['c4hero.icon'] = 'none'
    const html = exportWorkspaceAsHtml(ws, { techIcons })
    expect(logos(html)).toEqual({ cust: null, web: '#ti-kotlin', db: null })
    expect(html).toContain(KOTLIN)
    expect(html).not.toContain('id="ti-postgresql"')
  })

  it('falls back to the text colour when the brand colour vanishes on the node fill', () => {
    const ws = shop()
    ws.model.softwareSystems[0].containers[0].technology = 'Kafka'
    ws.views.configuration.styles.elements.push({ tag: 'Container', background: '#111111', color: '#eeeeee' })
    const { document } = dom(exportWorkspaceAsHtml(ws, { techIcons }))
    expect(document.querySelector('.stage[data-view="Containers"] [data-id="web"] .n-icon use')!.getAttribute('fill')).toBe('#eeeeee')
  })

  it('draws a category glyph as strokes in the vendor colour (TEA-386)', () => {
    const ws = shop()
    ws.model.softwareSystems[0].containers[1].technology = 'Amazon DynamoDB'
    const html = exportWorkspaceAsHtml(ws, { techIcons })
    expect(logos(html)).toEqual({ cust: null, web: '#ti-react', db: '#ti-aws-dynamodb' })
    expect(html).toMatch(/<symbol id="ti-aws-dynamodb" viewBox="0 0 24 24"><g fill="none" stroke="currentColor"[^>]*><ellipse /)
    const { document } = dom(html)
    const use = document.querySelector('.stage[data-view="Containers"] [data-id="db"] .n-icon use')!
    expect(use.getAttribute('color')).toBe('#FF9900')
    expect(document.querySelector('.stage[data-view="Containers"] [data-id="db"] .n-icon title')!.textContent).toBe('Amazon DynamoDB')
  })

  it('keeps the no-network guarantees with logos on', () => {
    const html = exportWorkspaceAsHtml(shop(), { techIcons })
    expect(html).not.toMatch(/url\((?!#)/)
    expect(html).not.toMatch(/href="(?!#)/)
    expect(exportWorkspaceAsHtml(shop(), { techIcons })).toBe(html)
  })
})

describe('exportWorkspaceAsHtml — relationship lifecycle status', () => {
  it('draws a status dot on edges, shows status in edge details, and filters edges by status', () => {
    const ws = shop()
    ws.model.relationships.find((r) => r.description === 'Reads from')!.status = 'Deprecated'
    ws.model.relationships.find((r) => r.description === 'Browses')!.status = 'Planned'

    const html = exportWorkspaceAsHtml(ws)
    const { document, window } = dom(html)

    // Context view has the implied Customer -> Shop edge with Planned status.
    const contextEdge = document.querySelector('.stage[data-view="Context"] .edge')!
    expect(contextEdge.getAttribute('data-status')).toBe('Planned')
    const dot = contextEdge.querySelector('circle.e-status')!
    expect(dot).not.toBeNull()
    expect(dot.getAttribute('fill')).toBe('var(--color-status-planned)')
    expect(dot.querySelector('title')!.textContent).toBe('Status: Planned')

    // Clicking the edge opens the details panel with its Status row.
    click(document, contextEdge)
    const details = document.getElementById('details')!
    expect(details.hidden).toBe(false)
    expect(details.textContent).toContain('Relationship')
    expect(details.textContent).toContain('Customer → Shop')
    expect(details.textContent).toContain('Planned')

    // Switch to Containers view and test the Status filter dropdown on edges.
    click(document, document.querySelector('.tab[data-view="Containers"]')!)
    const statusSelect = document.getElementById('status-filter') as HTMLSelectElement
    expect(statusSelect).not.toBeNull()
    statusSelect.value = 'Deprecated'
    statusSelect.dispatchEvent(new window.Event('change'))

    const containerEdges = [...document.querySelectorAll('.stage[data-view="Containers"] .edge')]
    const deprecatedEdge = containerEdges.find((e) => e.getAttribute('data-status') === 'Deprecated')!
    const plannedEdge = containerEdges.find((e) => e.getAttribute('data-status') === 'Planned')!
    expect(deprecatedEdge.classList.contains('hit')).toBe(true)
    expect(deprecatedEdge.classList.contains('dim')).toBe(false)
    expect(plannedEdge.classList.contains('dim')).toBe(true)
  })
})

describe('exportWorkspaceAsHtml — styles match the canvas (TEA-254)', () => {
  const PNG = 'data:image/png;base64,iVBORw0KGgo='

  function edgeLine(document: Document, description: string): Element {
    const edges = [...document.querySelectorAll('.stage[data-view="Containers"] .edge')]
    const edge = edges.find((e) => e.textContent?.includes(description))!
    return edge.querySelector('.e-line')!
  }

  it('resolves relationship styles with the same cascade, lifecycle defaults included', () => {
    const ws = shop()
    const reads = ws.model.relationships.find((r) => r.description === 'Reads from')!
    reads.status = 'Planned'
    reads.tags = [...reads.tags, 'Legacy']
    ws.model.relationships.find((r) => r.description === 'Browses')!.status = 'Deprecated'
    ws.views.configuration.styles.relationships = [
      { tag: 'Relationship', dashed: false },
      { tag: 'Legacy', color: '#ff0000' },
    ]
    const { document } = dom(exportWorkspaceAsHtml(ws))
    const readsLine = edgeLine(document, 'Reads from')
    expect(readsLine.getAttribute('stroke')).toBe('#ff0000')
    expect(readsLine.getAttribute('stroke-dasharray')).not.toBeNull()
    expect(edgeLine(document, 'Browses').getAttribute('opacity')).toBe('0.78')
  })

  it('draws relationship thickness, label colour and label font size', () => {
    const ws = shop()
    const reads = ws.model.relationships.find((r) => r.description === 'Reads from')!
    reads.tags = [...reads.tags, 'Legacy']
    ws.views.configuration.styles.relationships = [
      { tag: 'Legacy', color: '#ff0000', thickness: 6, fontSize: 16 },
    ]
    const { document } = dom(exportWorkspaceAsHtml(ws))
    const line = edgeLine(document, 'Reads from')
    expect(line.getAttribute('stroke-width')).toBe('6')
    const label = line.parentElement!.querySelector('.e-label')!
    expect(label.getAttribute('style')).toBe('--e-label:#ff0000;--e-label-size:16px')
    const plain = edgeLine(document, 'Browses')
    expect(plain.getAttribute('stroke-width')).toBe('1.6')
    expect(plain.parentElement!.querySelector('.e-label')!.getAttribute('style')).toBeNull()
  })

  it('keeps a relationship colour that is not a hex value out of the label style', () => {
    const ws = shop()
    ws.views.configuration.styles.relationships = [
      { tag: 'Relationship', color: 'red;background:url(https://evil.example/x)' },
    ]
    const html = exportWorkspaceAsHtml(ws)
    expect(html).not.toContain('--e-label:')
  })

  it('draws a tag style icon in the icon slot', () => {
    const ws = shop()
    ws.views.configuration.styles.elements.push({ tag: 'Container', icon: PNG })
    const { document } = dom(exportWorkspaceAsHtml(ws))
    const icon = document.querySelector('.stage[data-view="Containers"] .node image.n-icon')!
    expect(icon.getAttribute('href')).toBe(PNG)
  })
})

describe('exportWorkspaceAsHtml — dynamic view Flow Playback', () => {
  const DYNAMIC_FLOW_DSL = `
workspace "FlowShop" {
  model {
    cust = person "Customer"
    shop = softwareSystem "Shop" {
      web = container "Web App"
      api = container "API"
      db = container "Database"
      mailer = container "Mailer"
      cust -> web "Opens checkout"
      web -> api "Submits order"
      api -> db "Persists order"
      api -> mailer "Sends receipt"
    }
  }
  views {
    container shop "Containers" { include * }
    dynamic shop "Checkout" "Order flow" {
      cust -> web "Clicks pay"
      {
        api -> db "Saves order"
      }
      api -> mailer "Emails receipt"
      api -> web "Returns 201"
      autoLayout lr
    }
  }
}`

  it('exports dynamic views with step badges, parallel playback bar, and stays deterministic & CSP-safe', () => {
    const ws = parseDSL(DYNAMIC_FLOW_DSL).workspace
    const html = exportWorkspaceAsHtml(ws)
    expect(exportWorkspaceAsHtml(ws)).toBe(html)
    expect(html).toContain(`default-src 'none'`)
    expect(html).not.toMatch(/url\((?!#)/)
    expect(html).toContain('data-view="Checkout"')
    expect(html).toContain('id="flow-bar"')
    expect(html).toContain('class="e-badge"')
  })

  it('steps through dynamic frames in the exported viewer, highlighting parallel steps and resetting on Escape', () => {
    const ws = parseDSL(DYNAMIC_FLOW_DSL).workspace
    const { window, document } = dom(exportWorkspaceAsHtml(ws))

    // Hidden on static view
    const bar = document.getElementById('flow-bar') as HTMLElement
    expect(bar.hidden).toBe(true)

    // Switch to dynamic view
    click(document, document.querySelector('.tab[data-view="Checkout"]')!)
    expect(bar.hidden).toBe(false)
    expect(document.getElementById('flow-counter')!.textContent).toBe('3 steps')

    const stage = document.querySelector('.stage[data-view="Checkout"]')!

    // Step 1: cust -> web active, others dimmed
    click(document, document.getElementById('flow-next')!)
    expect(document.getElementById('flow-badge')!.textContent).toBe('Step 1')
    expect(document.getElementById('flow-caption')!.querySelector('.flow-desc')!.textContent).toBe('Clicks pay')
    expect(document.getElementById('flow-caption')!.querySelector('.flow-route')!.textContent).toBe('Customer → Web App')
    expect(document.getElementById('flow-counter')!.textContent).toBe(' of 3')
    expect(stage.querySelector('.node[data-id="cust"]')!.classList.contains('flow-active')).toBe(true)
    expect(stage.querySelector('.node[data-id="web"]')!.classList.contains('flow-active')).toBe(true)
    expect(stage.querySelector('.node[data-id="db"]')!.classList.contains('flow-dim')).toBe(true)

    // Step 2 (parallel): api -> db AND api -> mailer active together
    click(document, document.getElementById('flow-next')!)
    expect(document.getElementById('flow-badge')!.textContent).toBe('Step 2')
    expect((document.getElementById('flow-parallel') as HTMLElement).hidden).toBe(false)
    expect(document.getElementById('flow-parallel')!.textContent).toBe('2 at once')
    expect(document.querySelectorAll('#flow-caption .flow-lane')).toHaveLength(2)
    expect(stage.querySelectorAll('.edge.flow-active')).toHaveLength(2)
    expect(stage.querySelector('.node[data-id="api"]')!.classList.contains('flow-active')).toBe(true)
    expect(stage.querySelector('.node[data-id="db"]')!.classList.contains('flow-active')).toBe(true)
    expect(stage.querySelector('.node[data-id="mailer"]')!.classList.contains('flow-active')).toBe(true)
    expect(stage.querySelector('.node[data-id="cust"]')!.classList.contains('flow-visited')).toBe(true)

    // Prev returns to step 1
    click(document, document.getElementById('flow-prev')!)
    expect(document.getElementById('flow-badge')!.textContent).toBe('Step 1')

    // The step track jumps straight to a step
    expect(document.querySelectorAll('#flow-track .flow-seg')).toHaveLength(3)
    click(document, document.querySelector('#flow-track .flow-seg[data-frame="2"]')!)
    expect(document.getElementById('flow-badge')!.textContent).toBe('Step 3')
    click(document, document.querySelector('#flow-track .flow-seg[data-frame="0"]')!)
    expect(document.getElementById('flow-badge')!.textContent).toBe('Step 1')

    // Escape exits active playback and removes dimming
    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(stage.querySelectorAll('.node.flow-dim')).toHaveLength(0)
    expect(stage.querySelectorAll('.edge.flow-active')).toHaveLength(0)
  })
})
